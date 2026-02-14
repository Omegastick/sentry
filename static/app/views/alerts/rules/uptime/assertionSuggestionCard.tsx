import {Badge} from '@sentry/scraps/badge';
import {Button} from '@sentry/scraps/button';
import {Flex, Stack, Surface} from '@sentry/scraps/layout';
import {Text} from '@sentry/scraps/text';
import {Tooltip} from '@sentry/scraps/tooltip';

import {t, tct} from 'sentry/locale';
import type {AssertionSuggestion} from 'sentry/views/alerts/rules/uptime/types';

function getConfidenceBadgeVariant(confidence: number): 'success' | 'warning' | 'danger' {
  if (confidence >= 0.8) {
    return 'success';
  }
  if (confidence >= 0.5) {
    return 'warning';
  }
  return 'danger';
}

interface AssertionSuggestionCardProps {
  onApply: () => void;
  suggestion: AssertionSuggestion;
}

export function AssertionSuggestionCard({
  suggestion,
  onApply,
}: AssertionSuggestionCardProps) {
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
