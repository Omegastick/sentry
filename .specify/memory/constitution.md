# Sentry Backend Constitution

## Core Principles

### I. Convention Over Configuration
Sentry is a mature Django codebase with established patterns for every concern: endpoints, models, serialization, permissions, testing. New features MUST follow existing conventions rather than inventing new patterns. When adding a new endpoint, find an analogous existing endpoint and mirror its structure. The codebase is the style guide.

### II. Security by Default
Every database query MUST be scoped to the appropriate tenant boundary (organization, project). Permission checks are declarative, not imperative - define what scopes are required, let the framework enforce them. Never trust user-supplied IDs without validating ownership. This is non-negotiable in a multi-tenant system.

### III. Framework Trust
Use Django and DRF features directly. Do not wrap framework primitives in custom abstractions. Sentry's base classes (`OrganizationEndpoint`, `ProjectEndpoint`, etc.) exist to provide automatic permission checking and resource resolution - inherit from them rather than reimplementing their behavior. The silo architecture (`@region_silo_model`, `@region_silo_endpoint`) is load-bearing and must be respected.

### IV. Batch-Aware Data Access
All data access patterns must consider bulk operations. Serializers use a two-phase approach: batch-fetch related data first, then serialize individual objects. N+1 queries are a defect, not a style choice. This applies to every layer that touches the database.

### V. Test-Driven with Factories
Tests use factory methods that encapsulate model creation with sensible defaults. Direct model construction in tests is forbidden - factories ensure consistent setup and evolve with the schema. Tests are procedural and assertion-heavy with no branching logic. Test file paths mirror source paths.

### VI. Incremental Delivery
Features are gated behind feature flags and delivered incrementally. New functionality should be safe to merge even if incomplete - flags allow code to exist in production without being active. This enables continuous deployment without destabilizing the platform.

## Architectural Constraints

- **Silo boundaries are inviolable**: Region silo code cannot directly access control silo data and vice versa. Cross-silo communication uses defined RPC patterns.
- **Migrations must be backwards compatible**: The application may run with both old and new code simultaneously during deploys. Never assume all instances have the same schema.
- **API contracts are stable**: Response bodies use camelCase, IDs are returned as strings, errors use the `"detail"` key. Existing clients depend on these conventions.

## Governance

This constitution defines the principles that all implementation plans must satisfy. Detailed code patterns and examples are documented in `AGENTS.md`. The constitution governs *why* and *what*; AGENTS.md governs *how*.

**Version**: 1.0.0 | **Ratified**: 2026-02-16
