## ADDED Requirements

### Requirement: A task's stage belongs to its project

The system SHALL reject creating a task in, or moving it to, a stage that doesn't belong to the task's project.

#### Scenario: Stage of another project

- **WHEN** a request names a stage of another project
- **THEN** the system returns an error and doesn't change the task
