import {useCallback, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import styled from '@emotion/styled';
import {AnimatePresence} from 'framer-motion';

import {Alert} from '@sentry/scraps/alert';
import {Badge} from '@sentry/scraps/badge';
import {Button, type ButtonProps} from '@sentry/scraps/button';
import {Flex, Stack, Surface} from '@sentry/scraps/layout';
import {SlideOverPanel} from '@sentry/scraps/slideOverPanel';
import {Heading, Text} from '@sentry/scraps/text';
import {Tooltip} from '@sentry/scraps/tooltip';

import {addErrorMessage} from 'sentry/actionCreators/indicator';
import {DrawerBody} from 'sentry/components/globalDrawer/components';
import Placeholder from 'sentry/components/placeholder';
import {IconClose, IconSeer} from 'sentry/icons';
import {t, tct} from 'sentry/locale';
import {space} from 'sentry/styles/space';
import {uniqueId} from 'sentry/utils/guid';
import {fetchMutation, useMutation} from 'sentry/utils/queryClient';
import type RequestError from 'sentry/utils/requestError/requestError';
import {useHotkeys} from 'sentry/utils/useHotkeys';
import useOnClickOutside from 'sentry/utils/useOnClickOutside';
import useOrganization from 'sentry/utils/useOrganization';
import type {
  AndOp,
  Assertion,
  AssertionSuggestion,
  AssertionSuggestionsResponse,
  Op,
  PreviewCheckPayload,
} from 'sentry/views/alerts/rules/uptime/types';

interface AssertionSuggestionsButtonProps {
  /**
   * Current assertion value from the form
   */
  currentAssertion: Assertion | null;
  /**
   * Callback to get the current form data for the test request.
   */
  getFormData: () => {
    body: string | null;
    headers: Array<[string, string]>;
    method: string;
    timeoutMs: number;
    url: string | undefined;
  };
  /**
   * Callback when user applies a suggestion
   */
  onApplySuggestion: (updatedAssertion: Assertion) => void;
  /**
   * Button size
   */
  size?: ButtonProps['size'];
}

/**
 * Adds an `id` field to an assertion Op for the frontend
 */
function addIdToOp(op: Op): Op {
  const id = uniqueId();
  switch (op.op) {
    case 'and':
    case 'or':
      return {...op, id, children: op.children.map(addIdToOp)};
    case 'not':
      return {...op, id, operand: addIdToOp(op.operand)};
    default:
      return {...op, id};
  }
}

function getConfidenceBadgeVariant(confidence: number): 'success' | 'warning' | 'danger' {
  if (confidence >= 0.8) {
    return 'success';
  }
  if (confidence >= 0.5) {
    return 'warning';
  }
  return 'danger';
}

/**
 * Button component that generates AI-powered assertion suggestions using Seer.
 * Opens a side panel displaying suggestions that can be applied to the form.
 */
export function AssertionSuggestionsButton({
  getFormData,
  currentAssertion,
  onApplySuggestion,
  size,
}: AssertionSuggestionsButtonProps) {
  const organization = useOrganization();
  const [suggestions, setSuggestions] = useState<AssertionSuggestion[] | null>(null);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Use a ref to track the latest assertion value, since form model changes
  // may not trigger a re-render of this component.
  const currentAssertionRef = useRef(currentAssertion);
  currentAssertionRef.current = currentAssertion;

  const closePanel = useCallback(() => setIsPanelOpen(false), []);

  // Click outside to dismiss
  useOnClickOutside(panelRef, () => {
    if (isPanelOpen) {
      closePanel();
    }
  });

  // Escape to dismiss
  useHotkeys([
    {
      match: 'Escape',
      callback: () => {
        if (isPanelOpen) {
          closePanel();
        }
      },
    },
  ]);

  const {mutate: generateSuggestions, isPending} = useMutation<
    AssertionSuggestionsResponse,
    RequestError,
    PreviewCheckPayload
  >({
    mutationFn: (payload: PreviewCheckPayload) =>
      fetchMutation<AssertionSuggestionsResponse>({
        url: `/organizations/${organization.slug}/uptime-assertion-suggestions/`,
        method: 'POST',
        data: {...payload},
      }),
    onSuccess: response => {
      const {suggestions: responseSuggestions} = response;
      if (responseSuggestions && responseSuggestions.length > 0) {
        setSuggestions(responseSuggestions);
      } else {
        setIsPanelOpen(false);
      }
    },
    onError: () => {
      addErrorMessage(t('Failed to generate assertion suggestions'));
      setIsPanelOpen(false);
    },
  });

  const handleApplySuggestion = useCallback(
    (suggestion: AssertionSuggestion) => {
      const newOp = addIdToOp(suggestion.assertion_json);
      const current = currentAssertionRef.current;

      const newRoot: AndOp = current?.root
        ? {
            ...current.root,
            children: [...current.root.children, newOp],
          }
        : {
            op: 'and',
            id: uniqueId(),
            children: [newOp],
          };

      const newAssertion: Assertion = {root: newRoot};

      // Update the ref immediately so subsequent applies build on top of
      // each other, even if the parent hasn't re-rendered yet.
      currentAssertionRef.current = newAssertion;

      onApplySuggestion(newAssertion);
    },
    [onApplySuggestion]
  );

  const handleClick = useCallback(() => {
    if (suggestions && suggestions.length > 0) {
      setIsPanelOpen(true);
    } else {
      setIsPanelOpen(true);
      const formData = getFormData();

      if (!formData.url) {
        addErrorMessage(t('Please enter a URL first'));
        setIsPanelOpen(false);
        return;
      }

      generateSuggestions({
        url: formData.url,
        timeoutMs: formData.timeoutMs,
        method: formData.method,
        headers: formData.headers,
        body: formData.body,
      });
    }
  }, [suggestions, getFormData, generateSuggestions]);

  return (
    <div>
      <Button
        onClick={handleClick}
        busy={isPending}
        disabled={isPending}
        size={size}
        icon={<IconSeer />}
        aria-label={t('Use AI to suggest assertions based on response')}
      >
        {t('Suggest Assertions')}
      </Button>
      {createPortal(
        <AnimatePresence>
          {isPanelOpen && (
            <StyledSlideOverPanel
              ref={panelRef}
              position="right"
              ariaLabel={t('AI Assertion Suggestions')}
            >
              {({isOpening}) =>
                isOpening ? null : (
                  <PanelContent>
                    <DrawerHeaderStyled>
                      <Button
                        priority="transparent"
                        size="xs"
                        aria-label={t('Close Drawer')}
                        icon={<IconClose />}
                        onClick={closePanel}
                      >
                        {t('Close')}
                      </Button>
                      <DrawerHeaderBar />
                      <Flex gap="sm" align="center">
                        <IconSeer />
                        <Heading as="h3">{t('AI Assertion Suggestions')}</Heading>
                      </Flex>
                    </DrawerHeaderStyled>

                    <ScrollableDrawerBody>
                      <Alert.Container>
                        <Alert variant="info">
                          {t(
                            'These suggestions are generated by AI based on the HTTP response. Review each suggestion before applying.'
                          )}
                        </Alert>
                      </Alert.Container>

                      {isPending && (
                        <Stack gap="md">
                          {[1, 2, 3].map(i => (
                            <Placeholder key={i} height="80px" />
                          ))}
                        </Stack>
                      )}

                      {suggestions && suggestions.length > 0 && (
                        <Stack gap="lg">
                          <Stack gap="md">
                            {suggestions.map((suggestion, index) => (
                              <SuggestionCard
                                key={index}
                                suggestion={suggestion}
                                onApply={() => handleApplySuggestion(suggestion)}
                              />
                            ))}
                          </Stack>
                        </Stack>
                      )}
                    </ScrollableDrawerBody>
                  </PanelContent>
                )
              }
            </StyledSlideOverPanel>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}

interface SuggestionCardProps {
  onApply: () => void;
  suggestion: AssertionSuggestion;
}

function SuggestionCard({suggestion, onApply}: SuggestionCardProps) {
  const getAssertionLabel = () => {
    switch (suggestion.assertion_type) {
      case 'status_code':
        return tct('Status code [comparison] [value]', {
          comparison: suggestion.comparison.replace('_', ' '),
          value: suggestion.expected_value,
        });
      case 'json_path':
        if (suggestion.comparison === 'always') {
          return tct('[path] exists', {
            path: suggestion.json_path,
          });
        }
        return tct('[path] [comparison] [value]', {
          path: suggestion.json_path,
          comparison: suggestion.comparison.replace('_', ' '),
          value: `"${suggestion.expected_value}"`,
        });
      case 'header':
        if (suggestion.comparison === 'always') {
          return tct('Header [name] exists', {
            name: suggestion.header_name,
          });
        }
        return tct('Header [name] [comparison] [value]', {
          name: suggestion.header_name,
          comparison: suggestion.comparison.replace('_', ' '),
          value: `"${suggestion.expected_value}"`,
        });
      default:
        return t('Unknown assertion type');
    }
  };

  const confidencePercent = Math.round(suggestion.confidence * 100);

  return (
    <Surface variant="overlay" elevation="medium" padding="md">
      <Flex gap="md" justify="between">
        <Stack gap="sm" flex={1} minWidth={0} justify="around">
          <Text bold>{getAssertionLabel()}</Text>
          <Text size="sm">{suggestion.explanation}</Text>
        </Stack>
        <Stack gap="sm" align="end" flexShrink={0} justify="around">
          <Tooltip
            title={t('Likelihood this assertion remains stable across repeated checks.')}
          >
            <Badge
              variant={getConfidenceBadgeVariant(suggestion.confidence)}
              style={{whiteSpace: 'nowrap'}}
            >
              {tct('[percent]% confidence', {percent: confidencePercent})}
            </Badge>
          </Tooltip>
          <Button size="xs" onClick={onApply}>
            {t('Apply')}
          </Button>
        </Stack>
      </Flex>
    </Surface>
  );
}

const StyledSlideOverPanel = styled(SlideOverPanel)`
  box-shadow: 0 0 0 1px ${p => p.theme.dropShadowHeavy};
  border-left: 1px solid ${p => p.theme.tokens.border.primary};
`;

const PanelContent = styled('div')`
  display: flex;
  flex-direction: column;
  height: 100%;
`;

// Matches DrawerHeader from globalDrawer/components.tsx
// (can't use DrawerHeader directly — requires DrawerContentContext)
const DrawerHeaderStyled = styled('header')`
  position: sticky;
  top: 0;
  z-index: ${p => p.theme.zIndex.drawer + 1};
  background: ${p => p.theme.tokens.background.primary};
  justify-content: flex-start;
  display: flex;
  flex-shrink: 0;
  padding: ${space(1.5)};
  /* eslint-disable-next-line @sentry/scraps/use-semantic-token */
  box-shadow: ${p => p.theme.tokens.border.primary} 0 1px;
  padding-left: ${space(2)};
  padding-top: ${space(0.75)};
  padding-bottom: ${space(0.75)};
`;

const DrawerHeaderBar = styled('div')`
  margin: 0 ${space(2)};
  margin-left: ${space(1)};
  border-right: 1px solid ${p => p.theme.tokens.border.primary};
`;

const ScrollableDrawerBody = styled(DrawerBody)`
  flex: 1;
  overflow-y: auto;
`;
