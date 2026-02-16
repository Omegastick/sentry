# Sentry Development Guide for AI Agents

## Overview

Sentry is a developer-first error tracking and performance monitoring platform. This repository contains the main Sentry application, which is a large-scale Django application with a React frontend.

## Tech Stack

- **Language**: Python 3.13+
- **Framework**: Django 5.2+
- **API**: Django REST Framework with drf-spectacular for OpenAPI docs
- **Task Queue**: Celery 5.5+
- **Databases**: PostgreSQL (primary), Redis, ClickHouse (via Snuba)

## Project Structure

```
sentry/
├── src/
│   ├── sentry/           # Main Django application
│   │   ├── api/          # REST API endpoints
│   │   ├── models/       # Django models
│   │   ├── tasks/        # Celery tasks
│   │   ├── integrations/ # Third-party integrations
│   │   ├── issues/       # Issue tracking logic
│   │   └── web/          # Web views and middleware
│   ├── sentry_plugins/   # Plugin system
│   └── social_auth/      # Social authentication
├── static/               # Frontend application
├── tests/                # Backend test suite
├── fixtures/             # Test fixtures
└── config/               # Configuration files
```

## API Development

### Adding New Endpoints

1. Create endpoint in `src/sentry/api/endpoints/` or the relevant domain directory (e.g. `src/sentry/issues/endpoints/`)
2. Add URL pattern in `src/sentry/api/urls.py`
3. Document with drf-spectacular decorators
4. Add tests in `tests/sentry/api/endpoints/` (mirrors `src/` structure)

### API Endpoint Pattern

```python
from rest_framework.request import Request
from rest_framework.response import Response
from sentry.api.base import region_silo_endpoint
from sentry.api.bases.organization import OrganizationEndpoint
from sentry.api.serializers import serialize

@region_silo_endpoint
class MyEndpoint(OrganizationEndpoint):
    publish_status = {
        "GET": ApiPublishStatus.PUBLIC,
        "POST": ApiPublishStatus.PUBLIC,
    }

    def get(self, request: Request, organization) -> Response:
        return Response(serialize(obj, request.user))
```

**Base class hierarchy:**
- `OrganizationEndpoint` - for organization-scoped endpoints
- `ProjectEndpoint` - for project-scoped endpoints
- All methods receive `(self, request: Request, **resource_kwargs) -> Response`

### URL Routing

```python
# src/sentry/api/urls.py
re_path(
    r"^(?P<organization_id_or_slug>[^\/]+)/resource/$",
    MyEndpoint.as_view(),
    name="sentry-api-0-my-resource",
)
```

- Route names: `sentry-api-0-{resource-name}`
- URL patterns use `re_path()` with regex

### API Design Rules

1. Use `snake_case` for URL params
2. Use `camelCase` for request/response bodies
3. Return strings for numeric IDs
4. Implement pagination with `cursor`
5. Error responses MUST use `"detail"` key (DRF convention)

### Permissions

```python
from sentry.api.permissions import SentryPermission

class MyPermission(SentryPermission):
    scope_map = {
        'GET': ['org:read'],
        'POST': ['org:write'],
    }
```

### Serializers

**Input (DRF serializers):**
```python
from sentry.api.serializers.rest_framework import CamelSnakeSerializer

class MyInputSerializer(CamelSnakeSerializer):
    title = serializers.CharField(max_length=255)
```

**Output (Sentry serializer registry):**
```python
from sentry.api.serializers.base import Serializer, register

@register(MyModel)
class MyModelSerializer(Serializer):
    def get_attrs(self, item_list, user, **kwargs):
        # Batch fetch related data (avoid N+1)
        return {item: {"data": ...} for item in item_list}

    def serialize(self, obj, attrs, user, **kwargs):
        return {"id": str(obj.id), "data": attrs["data"]}
```

NEVER query the database in `serialize()` for bulk requests - always use `get_attrs()`.

## Model Patterns

```python
from sentry.db.models import Model, region_silo_model, sane_repr

@region_silo_model
class MyModel(Model):
    __relocation_scope__ = RelocationScope.Excluded

    user_id = HybridCloudForeignKey(settings.AUTH_USER_MODEL, on_delete="CASCADE")
    project = FlexibleForeignKey("sentry.Project", related_name="...")
    name = models.CharField(max_length=200)

    class Meta:
        app_label = "sentry"
        db_table = "sentry_mytable"
        unique_together = (("project", "user_id"),)

    __repr__ = sane_repr("project_id", "user_id")
```

**Custom field types:** `FlexibleForeignKey`, `HybridCloudForeignKey`, `BoundedPositiveIntegerField`

### Database Guidelines

1. Migrations must be backwards compatible
2. Add indexes for queries on large tables
3. Use `@region_silo_model` or `@control_silo_model`
4. Use `transaction.atomic(router.db_for_write(Model))` for write operations

## Security

### Preventing IDOR

Always scope queries by organization/project:

```python
# WRONG
resource = Resource.objects.get(id=request.data["resource_id"])

# RIGHT
resource = Resource.objects.get(
    id=request.data["resource_id"],
    organization_id=organization.id
)
```

## Testing

### Test Pattern

```python
from sentry.testutils.cases import APITestCase

class MyEndpointTest(APITestCase):
    endpoint = "sentry-api-0-my-endpoint"
    method = "post"

    def test_create(self):
        self.login_as(self.user)
        response = self.get_success_response(self.organization.slug, status_code=201)
        assert response.data["id"]
```

**Key helpers:**
- `self.login_as(user)` - authenticate
- `self.get_success_response(**kwargs)` - assert 2xx
- `self.get_error_response(**kwargs, status_code=400)` - assert error
- `self.create_user()`, `self.create_organization()`, `self.create_project()` - factories

**Rules:**
- Use factory methods (`self.create_*`), NEVER `Model.objects.create`
- Use `pytest` style, not `unittest`
- Tests should be procedural with no branching logic
- Test file location mirrors source: `src/sentry/foo/bar.py` → `tests/sentry/foo/test_bar.py`

## Common Patterns

### Feature Flags

```python
from sentry import features

if features.has('organizations:new-feature', organization):
    # New feature code
```

### Silo Architecture

- **Control Silo**: User auth, billing, organization management
- **Region Silo**: Project data, events, issues
- Use `@region_silo_endpoint` or `@control_silo_endpoint`

## File Location Map

- **Models**: `src/sentry/models/{model}.py`
- **API Endpoints**: `src/sentry/api/endpoints/{resource}.py`
- **Serializers**: `src/sentry/api/serializers/models/{model}.py`
- **Permissions**: `src/sentry/api/permissions.py`
- **Feature Flags**: `src/sentry/features/permanent.py` or `temporary.py`
- **Tests**: `tests/` mirrors `src/` structure
