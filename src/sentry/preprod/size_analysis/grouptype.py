from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from datetime import timezone as dt_timezone
from typing import Any, TypeAlias, TypedDict, override
from uuid import uuid4

from django.utils import timezone
from rest_framework import serializers

from sentry.api.serializers import Serializer, register
from sentry.issues.grouptype import GroupCategory, GroupType
from sentry.issues.issue_occurrence import IssueEvidence, IssueOccurrence
from sentry.preprod.models import SizeAnalysisDataSourceHandler, SizeAnalysisSubscription
from sentry.types.group import PriorityLevel
from sentry.workflow_engine.endpoints.validators.base import BaseDetectorTypeValidator
from sentry.workflow_engine.endpoints.validators.base.data_source import BaseDataSourceValidator
from sentry.workflow_engine.handlers.detector.base import (
    BaseDetectorHandler,
    DetectorOccurrence,
    GroupedDetectorEvaluationResult,
)
from sentry.workflow_engine.models import DataPacket
from sentry.workflow_engine.processors.data_condition_group import ProcessedDataConditionGroup
from sentry.workflow_engine.types import (
    DetectorEvaluationResult,
    DetectorPriorityLevel,
    DetectorSettings,
)

PacketT = dict[str, int]
EvaluationT: TypeAlias = None


class SizeAnalysisSubscriptionSerializerResponse(TypedDict):
    id: str
    projectId: int


@register(SizeAnalysisSubscription)
class SizeAnalysisSubscriptionSerializer(Serializer):
    @override
    def serialize(
        self, obj: SizeAnalysisSubscription, attrs: Any, user: Any, **kwargs: Any
    ) -> SizeAnalysisSubscriptionSerializerResponse:
        return {
            "id": str(obj.id),
            "projectId": obj.project_id,
        }


# As a DetectorEvaluationResult but fewer optional fields
@dataclass(frozen=True)
class PreprodEvaluationResult:
    priority: DetectorPriorityLevel
    occurrence: IssueOccurrence
    event_data: dict[str, Any]

    def to_detector_evaluation_result(self) -> DetectorEvaluationResult:
        return DetectorEvaluationResult(
            group_key=None,
            # TODO: check is_triggered should be False
            is_triggered=False,
            priority=self.priority,
            event_data=self.event_data,
            result=self.occurrence,
        )


class PreprodSizeAnalysisDetectorHandler(BaseDetectorHandler[PacketT, EvaluationT]):
    def evaluate_impl(self, data_packet: DataPacket[PacketT]) -> GroupedDetectorEvaluationResult:
        evaluation = self._evaluate_impl_impl(data_packet)
        result = {}
        if evaluation is not None:
            detector_evaluation = evaluation.to_detector_evaluation_result()
            result[detector_evaluation.group_key] = detector_evaluation
        return GroupedDetectorEvaluationResult(result=result, tainted=False)

    def _evaluate_impl_impl(
        self, data_packet: DataPacket[PacketT]
    ) -> PreprodEvaluationResult | None:

        id = uuid4().hex
        event_id = uuid4().hex
        fingerprint = [uuid4().hex]
        current_timestamp = datetime.now(dt_timezone.utc)

        project_id = self.detector.project_id

        tags: dict[str, Any] = {}

        occurrence = IssueOccurrence(
            id=id,
            project_id=project_id,
            event_id=event_id,
            fingerprint=fingerprint,
            issue_title="size",
            subtitle="A preprod static analysis issue was detected",
            resource_id=None,
            evidence_data={},
            evidence_display=[
                IssueEvidence(
                    name="Source",
                    value=data_packet.source_id,
                    important=True,
                )
            ],
            type=PreprodSizeAnalysisGroupType,
            detection_time=timezone.now(),
            level="warning",
            culprit=None,
        )

        event_data = {
            "event_id": event_id,
            "project_id": project_id,
            "platform": "android",
            "received": current_timestamp.timestamp(),
            "timestamp": current_timestamp.timestamp(),
            "tags": tags,
        }

        return PreprodEvaluationResult(
            priority=DetectorPriorityLevel.HIGH,
            occurrence=occurrence,
            event_data=event_data,
        )

    def extract_value(self, data_packet: DataPacket[PacketT]) -> EvaluationT:
        # While required by the interface nothing calls this except
        # for StatefulDetectorHandler.
        raise NotImplementedError

    def extract_dedupe_value(self, data_packet: DataPacket[PacketT]) -> int:
        # While required by the interface nothing calls this except
        # for StatefulDetectorHandler.
        raise NotImplementedError

    def create_occurrence(
        self,
        evaluation_result: ProcessedDataConditionGroup,
        data_packet: DataPacket[PacketT],
        priority: DetectorPriorityLevel,
    ) -> tuple[DetectorOccurrence, dict[str, Any]]:
        # While required by the interface nothing calls this except
        # for StatefulDetectorHandler.
        raise NotImplementedError


class SizeAnalysisDataSourceValidator(BaseDataSourceValidator["SizeAnalysisSubscription"]):
    """
    Data source validator for size analysis subscriptions.

    This handles creating/updating the SizeAnalysisSubscription when a detector
    is created/updated.
    """

    class Meta:
        model = SizeAnalysisSubscription
        fields: list[str] = []

    @property
    def data_source_type_handler(self) -> type:
        return SizeAnalysisDataSourceHandler

    def create_source(self, validated_data: dict[str, Any]) -> SizeAnalysisSubscription:
        return SizeAnalysisSubscription.objects.create(project=self.context["project"])


class PreprodSizeAnalysisDetectorValidator(BaseDetectorTypeValidator):
    data_sources = serializers.ListField(child=SizeAnalysisDataSourceValidator(), required=False)

    def validate_data_sources(self, value: list[Any]) -> list[Any]:
        if not value:
            raise serializers.ValidationError("At least one data source is required")
        return value


@dataclass(frozen=True)
class PreprodSizeAnalysisGroupType(GroupType):
    type_id = 11003
    slug = "preprod_size_analysis"
    description = "Size Analysis"
    category = GroupCategory.PREPROD.value
    category_v2 = GroupCategory.PREPROD.value
    default_priority = PriorityLevel.LOW
    released = False
    enable_auto_resolve = True
    enable_escalation_detection = False
    detector_settings = DetectorSettings(
        handler=PreprodSizeAnalysisDetectorHandler,
        validator=PreprodSizeAnalysisDetectorValidator,
        config_schema={
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "description": "Configuration for preprod static analysis detector",
            "type": "object",
            "properties": {
                "metric": {
                    "type": "string",
                    "description": "The metric to monitor",
                },
                "measurement": {
                    "type": "string",
                    "description": "The measurement to track",
                },
            },
            "required": ["metric", "measurement"],
            "additionalProperties": False,
        },
    )
