import {useCallback, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import styled from '@emotion/styled';
import {AnimatePresence} from 'framer-motion';

import {Alert} from '@sentry/scraps/alert';
import {Badge} from '@sentry/scraps/badge';
import {Button, type ButtonProps} from '@sentry/scraps/button';
import {Flex, Stack} from '@sentry/scraps/layout';
import {SlideOverPanel} from '@sentry/scraps/slideOverPanel';
import {Heading, Text} from '@sentry/scraps/text';

import {addErrorMessage, addSuccessMessage} from 'sentry/actionCreators/indicator';
import LoadingIndicator from 'sentry/components/loadingIndicator';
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
        addSuccessMessage(
          tct('Generated [count] assertion suggestions', {
            count: responseSuggestions.length,
          })
        );
      } else {
        addErrorMessage(t('No suggestions could be generated for this response'));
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
      addSuccessMessage(t('Assertion added'));
    },
    [onApplySuggestion]
  );

  const handleApplyAll = useCallback(() => {
    if (!suggestions || suggestions.length === 0) {
      return;
    }

    const newOps = suggestions.map(s => addIdToOp(s.assertion_json));
    const current = currentAssertionRef.current;

    const newRoot: AndOp = current?.root
      ? {
          ...current.root,
          children: [...current.root.children, ...newOps],
        }
      : {
          op: 'and',
          id: uniqueId(),
          children: newOps,
        };

    const newAssertion: Assertion = {root: newRoot};
    currentAssertionRef.current = newAssertion;

    onApplySuggestion(newAssertion);
    setIsPanelOpen(false);
    addSuccessMessage(
      tct('Added [count] assertions', {
        count: suggestions.length,
      })
    );
  }, [suggestions, onApplySuggestion]);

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
                    <PanelHeader>
                      <Button
                        priority="transparent"
                        size="xs"
                        aria-label={t('Close Panel')}
                        icon={<IconClose />}
                        onClick={closePanel}
                      >
                        {t('Close')}
                      </Button>
                      <HeaderBar />
                      <Flex gap="sm" align="center">
                        <IconSeer />
                        <Heading as="h3">{t('AI Assertion Suggestions')}</Heading>
                      </Flex>
                    </PanelHeader>

                    <PanelBody>
                      {isPending && (
                        <LoadingIndicator>
                          {t('Generating suggestions...')}
                        </LoadingIndicator>
                      )}

                      {suggestions && suggestions.length > 0 && (
                        <Stack gap="lg">
                          <Alert.Container>
                            <Alert variant="info">
                              {t(
                                'These suggestions are generated by AI based on the HTTP response. Review each suggestion before applying.'
                              )}
                            </Alert>
                          </Alert.Container>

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
                    </PanelBody>

                    {suggestions && suggestions.length > 0 && (
                      <PanelFooter>
                        <Flex gap="sm" justify="end">
                          <Button onClick={closePanel}>{t('Close')}</Button>
                          <Button onClick={handleApplyAll} priority="primary">
                            {t('Apply All')}
                          </Button>
                        </Flex>
                      </PanelFooter>
                    )}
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
    <SuggestionCardContainer>
      <Stack gap="sm">
        <Flex justify="between" align="center">
          <Text bold>{getAssertionLabel()}</Text>
          <Badge
            variant={getConfidenceBadgeVariant(suggestion.confidence)}
            style={{whiteSpace: 'nowrap'}}
          >
            {tct('[percent]% confidence', {percent: confidencePercent})}
          </Badge>
        </Flex>
        <Text size="sm">{suggestion.explanation}</Text>
        <Flex justify="end">
          <Button size="xs" onClick={onApply}>
            {t('Apply')}
          </Button>
        </Flex>
      </Stack>
    </SuggestionCardContainer>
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

const PanelHeader = styled('header')`
  position: sticky;
  top: 0;
  z-index: 1;
  background: ${p => p.theme.tokens.background.primary};
  display: flex;
  align-items: center;
  padding: ${space(0.75)} ${space(2)};
  /* eslint-disable-next-line @sentry/scraps/use-semantic-token */
  box-shadow: ${p => p.theme.tokens.border.primary} 0 1px;
`;

const HeaderBar = styled('div')`
  margin: 0 ${space(2)} 0 ${space(1)};
  border-right: 1px solid ${p => p.theme.tokens.border.primary};
  align-self: stretch;
`;

const PanelBody = styled('aside')`
  flex: 1;
  overflow-y: auto;
  padding: ${space(2)} 24px;
  font-size: ${p => p.theme.font.size.md};
`;

const PanelFooter = styled('div')`
  padding: ${space(2)};
  border-top: 1px solid ${p => p.theme.tokens.border.primary};
`;

const SuggestionCardContainer = styled('div')`
  padding: ${space(2)};
  border: 1px solid ${p => p.theme.tokens.border.primary};
  border-radius: ${p => p.theme.radius.md};
  background: ${p => p.theme.tokens.background.secondary};
`;
