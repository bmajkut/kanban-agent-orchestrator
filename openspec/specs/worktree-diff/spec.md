# worktree-diff Specification

## Purpose

Diff preview of a workspace's changes against its base branch, split by file, with efficient rendering for a large number of files.

## Requirements

### Requirement: Worktree diff preview against the base branch

System SHALL show the diff of a workspace's changes against its base branch (`base...HEAD`), split by file.

#### Scenario: Display the diff

- **WHEN** the user opens a workspace's diff view
- **THEN** the system computes the `base_branch...HEAD` diff in the worktree directory and renders it split by changed file

#### Scenario: No changes

- **WHEN** a workspace has no changes relative to its base branch
- **THEN** the system shows a clear "no changes" state

#### Scenario: Uncommitted changes in the worktree

- **WHEN** the worktree has uncommitted changes (working tree / staging)
- **THEN** the system includes them in the diff preview, so it reflects the agent's actual work in progress

### Requirement: Diff performance for many files

System SHALL render the diff usefully even with a large number of changed files (e.g. list virtualization), without freezing the UI.

#### Scenario: Large diff

- **WHEN** the diff spans many files
- **THEN** the UI stays responsive, and files load/render progressively
