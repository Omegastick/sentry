import {useCallback, useEffect, useRef} from 'react';
import styled from '@emotion/styled';

import {Alert} from '@sentry/scraps/alert';
import {Badge} from '@sentry/scraps/badge';
import {Button, type ButtonProps} from '@sentry/scraps/button';
import {Flex, Stack, Surface} from '@sentry/scraps/layout';
import {Heading, Text} from '@sentry/scraps/text';
import {Tooltip} from '@sentry/scraps/tooltip';

import {addErrorMessage} from 'sentry/actionCreators/indicator';
import useDrawer from 'sentry/components/globalDrawer';
import {DrawerBody, DrawerHeader} from 'sentry/components/globalDrawer/components';
import Placeholder from 'sentry/components/placeholder';
import {IconSeer} from 'sentry/icons';
import {t, tct} from 'sentry/locale';
import {uniqueId} from 'sentry/utils/guid';
import {fetchMutation, useMutation} from 'sentry/utils/queryClient';
import type RequestError from 'sentry/utils/requestError/requestError';
import useOrganization from 'sentry/utils/useOrganization';
import type {
  AndOp,
  Assertion,
  AssertionSuggestion,
  AssertionSuggestionsResponse,
  Op,
  PreviewCheckPayload,
} from 'sentry/views/alerts/rules/uptime/types';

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

// ---------------------------------------------------------------------------
// Module-level ref to pass context from button → drawer content.
// The drawer content component reads from this on mount rather than
// receiving props (which would be stale due to openDrawer's closure).
// ---------------------------------------------------------------------------
const drawerContext: {
  onApply: ((suggestion: AssertionSuggestion) => void) | null;
  payload: PreviewCheckPayload | null;
} = {
  payload: null,
  onApply: null,
};

// ---------------------------------------------------------------------------
// Hook: useAssertionSuggestionsDrawer
// ---------------------------------------------------------------------------

function useAssertionSuggestionsDrawer() {
  const {openDrawer} = useDrawer();

  return useCallback(
    (
      payload: PreviewCheckPayload,
      onApply: (suggestion: AssertionSuggestion) => void
    ) => {
      drawerContext.payload = payload;
      drawerContext.onApply = onApply;
      openDrawer(() => <SuggestionsDrawerContent />, {
        ariaLabel: t('AI Assertion Suggestions'),
      });
    },
    [openDrawer]
  );
}

// ---------------------------------------------------------------------------
// Button component
// ---------------------------------------------------------------------------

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
 * Button component that generates AI-powered assertion suggestions using Seer.
 * Opens a drawer displaying suggestions that can be applied to the form.
 */
export function AssertionSuggestionsButton({
  getFormData,
  currentAssertion,
  onApplySuggestion,
  size,
}: AssertionSuggestionsButtonProps) {
  const {isDrawerOpen} = useDrawer();
  const openSuggestionsDrawer = useAssertionSuggestionsDrawer();

  // Use a ref to track the latest assertion value, since form model changes
  // may not trigger a re-render of this component.
  const currentAssertionRef = useRef(currentAssertion);
  currentAssertionRef.current = currentAssertion;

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
    const formData = getFormData();

    if (!formData.url) {
      addErrorMessage(t('Please enter a URL first'));
      return;
    }

    openSuggestionsDrawer(
      {
        url: formData.url,
        timeoutMs: formData.timeoutMs,
        method: formData.method,
        headers: formData.headers,
        body: formData.body,
      },
      handleApplySuggestion
    );
  }, [getFormData, openSuggestionsDrawer, handleApplySuggestion]);

  return (
    <Button
      onClick={handleClick}
      disabled={isDrawerOpen}
      size={size}
      icon={<IconSeer />}
      aria-label={t('Use AI to suggest assertions based on response')}
    >
      {t('Suggest Assertions')}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Drawer content (self-contained — no props, reads from drawerContext)
// ---------------------------------------------------------------------------

/**
 * Drawer content that owns its own data fetching lifecycle.
 * Rendered inside GlobalDrawer's context so DrawerHeader/DrawerBody
 * work correctly and state updates cause re-renders.
 *
 * Reads initial payload and callback from the module-level drawerContext,
 * following the same pattern as feedbackOnboarding/sidebar.tsx where
 * DrawerContent receives no props and reads from stores/hooks.
 */
function SuggestionsDrawerContent() {
  const organization = useOrganization();
  const {closeDrawer} = useDrawer();

  // Read from module-level context once on mount
  const payloadRef = useRef(drawerContext.payload!);
  const onApplyRef = useRef(drawerContext.onApply!);

  const {mutate, data, isPending, isIdle} = useMutation<
    AssertionSuggestionsResponse,
    RequestError,
    PreviewCheckPayload
  >({
    mutationFn: (p: PreviewCheckPayload) =>
      fetchMutation<AssertionSuggestionsResponse>({
        url: `/organizations/${organization.slug}/uptime-assertion-suggestions/`,
        method: 'POST',
        data: {...p},
      }),
    onSuccess: response => {
      if (!response.suggestions || response.suggestions.length === 0) {
        closeDrawer();
      }
    },
    onError: () => {
      addErrorMessage(t('Failed to generate assertion suggestions'));
      closeDrawer();
    },
  });

  // Fire the mutation once on mount
  const hasFired = useRef(false);
  useEffect(() => {
    if (!hasFired.current) {
      hasFired.current = true;
      mutate(payloadRef.current);
    }
  }, [mutate]);

  const suggestions = data?.suggestions ?? null;
  const isLoading = isIdle || isPending;

  return (
    <div>
      <DrawerHeader>
        <Flex gap="sm" align="center">
          <IconSeer />
          <Heading as="h3">{t('AI Assertion Suggestions')}</Heading>
        </Flex>
      </DrawerHeader>

      <ScrollableDrawerBody>
        <Alert.Container>
          <Alert variant="info">
            {t(
              'These suggestions are generated by AI based on the HTTP response. Review each suggestion before applying.'
            )}
          </Alert>
        </Alert.Container>

        {isLoading && (
          <Stack gap="md">
            {[1, 2, 3].map(i => (
              <Placeholder key={i} height="80px" />
            ))}
          </Stack>
        )}

        {suggestions && suggestions.length > 0 && (
          <Stack gap="md">
            {suggestions.map((suggestion, index) => (
              <SuggestionCard
                key={index}
                suggestion={suggestion}
                onApply={() => onApplyRef.current(suggestion)}
              />
            ))}
          </Stack>
        )}
      </ScrollableDrawerBody>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Suggestion card
// ---------------------------------------------------------------------------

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

const ScrollableDrawerBody = styled(DrawerBody)`
  flex: 1;
  overflow-y: auto;
`;
