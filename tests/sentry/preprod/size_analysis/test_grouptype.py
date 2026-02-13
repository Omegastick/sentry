from __future__ import annotations

from unittest import mock

from sentry.api.serializers import serialize
from sentry.preprod.models import SizeAnalysisSubscription
from sentry.preprod.size_analysis.grouptype import (
    PreprodSizeAnalysisDetectorHandler,
    PreprodSizeAnalysisDetectorValidator,
    PreprodSizeAnalysisGroupType,
    SizeAnalysisDataSourceValidator,
)
from sentry.preprod.size_analysis.types import DATA_SOURCE_SIZE_ANALYSIS
from sentry.testutils.cases import TestCase
from sentry.testutils.silo import region_silo_test
from sentry.workflow_engine.models import DataPacket
from sentry.workflow_engine.models.data_condition import Condition
from sentry.workflow_engine.processors.data_packet import process_data_packet
from sentry.workflow_engine.types import DetectorPriorityLevel


@region_silo_test
class PreprodSizeAnalysisDetectorValidatorTest(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.data_condition_group = self.create_data_condition_group(
            organization=self.project.organization
        )
        self.context = {
            "organization": self.project.organization,
            "project": self.project,
            "request": self.make_request(),
        }

    def test_create_detector(self):
        data = {
            "name": "Test Detector",
            "type": PreprodSizeAnalysisGroupType.slug,
            "dataSources": [{}],
            "conditionGroup": {
                "logicType": self.data_condition_group.logic_type,
                "conditions": [
                    {
                        "type": Condition.GREATER,
                        "comparison": 100,
                        "conditionResult": DetectorPriorityLevel.HIGH,
                    },
                    {
                        "type": Condition.LESS_OR_EQUAL,
                        "comparison": 100,
                        "conditionResult": DetectorPriorityLevel.OK,
                        "conditionGroupId": self.data_condition_group.id,
                    },
                ],
            },
            "config": {
                "metric": "max_install_size",
                "measurement": "max",
            },
        }
        detector = PreprodSizeAnalysisDetectorValidator(data=data, context=self.context)
        assert detector.is_valid(), detector.errors
        detector.save()

    def test_create_detector_rejects_empty_data_sources(self):
        data = {
            "name": "Test Detector",
            "type": PreprodSizeAnalysisGroupType.slug,
            "dataSources": [],
            "conditionGroup": {
                "logicType": self.data_condition_group.logic_type,
                "conditions": [],
            },
            "config": {
                "metric": "max_install_size",
                "measurement": "max",
            },
        }
        detector = PreprodSizeAnalysisDetectorValidator(data=data, context=self.context)
        assert not detector.is_valid()
        assert "dataSources" in detector.errors

    def test_create_detector_with_datasource(self):
        data = {
            "name": "Test Detector with DataSource",
            "type": PreprodSizeAnalysisGroupType.slug,
            "dataSources": [{}],
            "conditionGroup": {
                "logicType": self.data_condition_group.logic_type,
                "conditions": [],
            },
            "config": {
                "metric": "max_install_size",
                "measurement": "max",
            },
        }
        detector = PreprodSizeAnalysisDetectorValidator(data=data, context=self.context)
        assert detector.is_valid(), detector.errors
        result = detector.save()

        assert result.data_sources.count() == 1
        data_source = result.data_sources.first()
        assert data_source.type == DATA_SOURCE_SIZE_ANALYSIS


@region_silo_test
class SizeAnalysisDataSourceValidatorTest(TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.context = {
            "organization": self.project.organization,
            "project": self.project,
            "request": self.make_request(),
        }

    def test_create_subscription(self):
        data: dict[str, str] = {}
        validator = SizeAnalysisDataSourceValidator(data=data, context=self.context)
        assert validator.is_valid(), validator.errors

        subscription = validator.validated_data["_creator"].create()
        assert isinstance(subscription, SizeAnalysisSubscription)
        assert subscription.project == self.project

    def test_create_subscription_empty_config(self):

        data: dict[str, str] = {}
        validator = SizeAnalysisDataSourceValidator(data=data, context=self.context)
        assert validator.is_valid(), validator.errors

        subscription = validator.validated_data["_creator"].create()
        assert isinstance(subscription, SizeAnalysisSubscription)


@region_silo_test
class SizeAnalysisSubscriptionSerializerTest(TestCase):
    def test_serialize(self):
        subscription = SizeAnalysisSubscription.objects.create(project=self.project)
        result = serialize(subscription)

        assert result["id"] == str(subscription.id)
        assert result["projectId"] == self.project.id


# The flow here is:
# - We acquire a DetectorHandler `handler`. [1]
# - *something* makes a DataPacket `packet` [2]
# - `key_to_evaluation_result = handler.evaluate(packet)` [3][4]


# [1]: DetectorHandlers wrap Detectors (a DB model) Detectors contain
# a config which DetectorHandlers use to decide what to create an issue
# on.
# [2]: Typically as part of the Detector we've created a Datasource which
# registers a subscription and we receive data pushed to it via a Celery task.
# [3]: This returns `evaluate_impl(packet).result` + some logging
# [4]: Both DataPacket's and GroupedDetectorEvaluationResult support
# batches (keyed via strings) if you are not doing batches you just
# use None (e.g. `{None: ...}`


@region_silo_test
class PreprodSizeAnalysisDetectorHandlerTest(TestCase):
    def test_evaluate_creates_occurrence(self):
        detector = self.create_detector(
            name="test-detector",
            type=PreprodSizeAnalysisGroupType.slug,
            config={"metric": "max_install_size", "measurement": "max"},
        )

        data_packet: DataPacket[dict[str, int]] = DataPacket(
            source_id="test", packet={"install_size": 5000000}
        )
        handler = PreprodSizeAnalysisDetectorHandler(detector)
        evaluation_result = handler.evaluate(data_packet)

        # PreprodSizeAnalysisDetectorHandler always creates an occurrence
        assert None in evaluation_result
        result = evaluation_result[None]
        assert result.priority == DetectorPriorityLevel.HIGH
        assert result.result is not None


@region_silo_test
class PreprodSizeAnalysisDetectorHandlerIntegrationTest(TestCase):
    def test_e2e(self):
        context = {
            "organization": self.organization,
            "project": self.project,
            "request": self.make_request(),
        }
        data = {
            "name": "Test Detector",
            "type": PreprodSizeAnalysisGroupType.slug,
            "dataSources": [{"config": {"threshold": 1000000}}],
            "conditionGroup": {
                "logicType": "any",
                "conditions": [],
            },
            "config": {
                "metric": "max_install_size",
                "measurement": "max",
            },
        }
        with self.tasks():
            validator = PreprodSizeAnalysisDetectorValidator(data=data, context=context)
            assert validator.is_valid(), validator.errors
            detector = validator.save()

        source_id = detector.data_sources.first().source_id
        packet: DataPacket[dict[str, int]] = DataPacket(
            source_id=source_id,
            packet={"install_size": 5000000, "download_size": 2000000},
        )

        with mock.patch(
            "sentry.workflow_engine.processors.detector.produce_occurrence_to_kafka"
        ) as mock_produce_occurrence_to_kafka:
            process_data_packet(packet, DATA_SOURCE_SIZE_ANALYSIS)

        assert mock_produce_occurrence_to_kafka.call_count == 1
