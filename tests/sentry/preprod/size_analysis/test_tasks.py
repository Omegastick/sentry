from unittest.mock import patch

from sentry.preprod.models import PreprodArtifactSizeMetrics, SizeAnalysisSubscription
from sentry.preprod.size_analysis.grouptype import PreprodSizeAnalysisGroupType
from sentry.preprod.size_analysis.models import ComparisonResults, SizeMetricDiffItem
from sentry.preprod.size_analysis.tasks import maybe_emit_issues
from sentry.preprod.size_analysis.types import DATA_SOURCE_SIZE_ANALYSIS
from sentry.testutils.cases import TestCase
from sentry.workflow_engine.models import DataSource, DataSourceDetector


class MaybeEmitIssuesTest(TestCase):
    """Tests for the maybe_emit_issues function."""

    def _create_comparison_results(
        self,
        head_install_size: int = 5000000,
        head_download_size: int = 2000000,
        base_install_size: int = 4000000,
        base_download_size: int = 1500000,
    ) -> ComparisonResults:
        """Helper to create ComparisonResults with the given sizes."""
        return ComparisonResults(
            diff_items=[],
            insight_diff_items=[],
            size_metric_diff_item=SizeMetricDiffItem(
                metrics_artifact_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
                identifier=None,
                head_install_size=head_install_size,
                head_download_size=head_download_size,
                base_install_size=base_install_size,
                base_download_size=base_download_size,
            ),
            skipped_diff_item_comparison=False,
        )

    def test_maybe_emit_issues_triggers_detector_evaluation(self):
        """Test that maybe_emit_issues creates a DataPacket and triggers detector evaluation."""
        head_artifact = self.create_preprod_artifact(project=self.project, app_id="com.example.app")
        base_artifact = self.create_preprod_artifact(project=self.project, app_id="com.example.app")

        head_metric = self.create_preprod_artifact_size_metrics(
            head_artifact,
            metrics_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
            identifier=None,
            max_install_size=5000000,
            max_download_size=2000000,
            state=PreprodArtifactSizeMetrics.SizeAnalysisState.COMPLETED,
        )

        base_metric = self.create_preprod_artifact_size_metrics(
            base_artifact,
            metrics_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
            identifier=None,
            max_install_size=4000000,
            max_download_size=1500000,
            state=PreprodArtifactSizeMetrics.SizeAnalysisState.COMPLETED,
        )

        subscription = SizeAnalysisSubscription.objects.create(project=self.project)

        detector = self.create_detector(
            name="test-detector",
            type=PreprodSizeAnalysisGroupType.slug,
            config={"metric": "max_install_size", "measurement": "max"},
        )

        data_source = DataSource.objects.create(
            organization=self.organization,
            source_id=str(subscription.id),
            type=DATA_SOURCE_SIZE_ANALYSIS,
        )
        DataSourceDetector.objects.create(
            data_source=data_source,
            detector=detector,
        )

        comparison_results = self._create_comparison_results()

        with self.feature("organizations:preprod-issues"):
            with patch(
                "sentry.workflow_engine.processors.detector.produce_occurrence_to_kafka"
            ) as mock_produce:
                maybe_emit_issues(comparison_results, head_metric, base_metric)

            # Verify that the detector evaluation produced an occurrence
            assert mock_produce.call_count == 1

    def test_maybe_emit_issues_no_linked_detectors(self):
        """Test that maybe_emit_issues handles no linked detectors gracefully."""
        # Create artifacts and metrics
        head_artifact = self.create_preprod_artifact(project=self.project, app_id="com.example.app")
        base_artifact = self.create_preprod_artifact(project=self.project, app_id="com.example.app")

        head_metric = self.create_preprod_artifact_size_metrics(
            head_artifact,
            metrics_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
            identifier=None,
            max_install_size=5000000,
            max_download_size=2000000,
            state=PreprodArtifactSizeMetrics.SizeAnalysisState.COMPLETED,
        )

        base_metric = self.create_preprod_artifact_size_metrics(
            base_artifact,
            metrics_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
            identifier=None,
            max_install_size=4000000,
            max_download_size=1500000,
            state=PreprodArtifactSizeMetrics.SizeAnalysisState.COMPLETED,
        )

        # Create a subscription
        subscription = SizeAnalysisSubscription.objects.create(project=self.project)

        # Create a data source but don't link any detectors
        DataSource.objects.create(
            organization=self.organization,
            source_id=str(subscription.id),
            type=DATA_SOURCE_SIZE_ANALYSIS,
        )

        comparison_results = self._create_comparison_results()

        with self.feature("organizations:preprod-issues"):
            with patch(
                "sentry.workflow_engine.processors.detector.produce_occurrence_to_kafka"
            ) as mock_produce:
                # Should not raise an error
                maybe_emit_issues(comparison_results, head_metric, base_metric)

            # No detectors means no occurrences produced
            assert mock_produce.call_count == 0

    def test_maybe_emit_issues_no_subscription(self):
        """Test that maybe_emit_issues handles missing subscription gracefully."""
        # Create artifacts and metrics
        head_artifact = self.create_preprod_artifact(project=self.project, app_id="com.example.app")
        base_artifact = self.create_preprod_artifact(project=self.project, app_id="com.example.app")

        head_metric = self.create_preprod_artifact_size_metrics(
            head_artifact,
            metrics_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
            identifier=None,
            max_install_size=5000000,
            max_download_size=2000000,
            state=PreprodArtifactSizeMetrics.SizeAnalysisState.COMPLETED,
        )

        base_metric = self.create_preprod_artifact_size_metrics(
            base_artifact,
            metrics_type=PreprodArtifactSizeMetrics.MetricsArtifactType.MAIN_ARTIFACT,
            identifier=None,
            max_install_size=4000000,
            max_download_size=1500000,
            state=PreprodArtifactSizeMetrics.SizeAnalysisState.COMPLETED,
        )

        comparison_results = self._create_comparison_results()

        with self.feature("organizations:preprod-issues"):
            with patch(
                "sentry.workflow_engine.processors.detector.produce_occurrence_to_kafka"
            ) as mock_produce:
                # Should not raise an error for non-existent subscription
                maybe_emit_issues(comparison_results, head_metric, base_metric)

            # No subscription means no occurrences produced via data packet
            assert mock_produce.call_count == 0
