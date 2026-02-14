import {useCallback, useRef} from 'react';

import {Button, type ButtonProps} from '@sentry/scraps/button';

import {addErrorMessage} from 'sentry/actionCreators/indicator';
import useDrawer from 'sentry/components/globalDrawer';
import {IconSeer} from 'sentry/icons';
import {t} from 'sentry/locale';
import {uniqueId} from 'sentry/utils/guid';
import {AssertionSuggestionsDrawerContent} from 'sentry/views/alerts/rules/uptime/assertionSuggestionsDrawerContent';
import type {
  AndOp,
  Assertion,
  AssertionSuggestion,
  Op,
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
  const {openDrawer, isDrawerOpen} = useDrawer();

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

    openDrawer(
      () => (
        <AssertionSuggestionsDrawerContent
          payload={{
            url: formData.url,
            timeoutMs: formData.timeoutMs,
            method: formData.method,
            headers: formData.headers,
            body: formData.body,
          }}
          onApply={handleApplySuggestion}
        />
      ),
      {ariaLabel: t('AI Assertion Suggestions')}
    );
  }, [getFormData, openDrawer, handleApplySuggestion]);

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
