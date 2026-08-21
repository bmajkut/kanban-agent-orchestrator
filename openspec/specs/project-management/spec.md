# project-management Specification

## Purpose

Project management in Agent Board: creating, editing, and deleting projects linked to a local git repository, plus validating the availability of git and the repo path.

## Requirements

### Requirement: Create a project with a repo directory

System SHALL allow creating a project with a name, a path to a repository directory on disk (`repo_path`), and a base branch (`default_branch`).

#### Scenario: Create a valid project

- **WHEN** the user provides a name, an existing path that is a git repository, and the name of an existing branch
- **THEN** the system saves the project in the database and shows it in the project list

#### Scenario: Path is not a git repository

- **WHEN** the user provides a path that does not contain a git repository
- **THEN** the system rejects the creation and reports that the directory is not a git repository

#### Scenario: Base branch does not exist

- **WHEN** the user provides a `default_branch` that doesn't exist in the repository
- **THEN** the system rejects the creation and reports the missing branch

### Requirement: Edit and delete a project

System SHALL allow editing a project's name and `default_branch`, and deleting a project.

#### Scenario: Delete a project with tasks

- **WHEN** the user deletes a project that has tasks and workspaces
- **THEN** the system asks for confirmation and, once confirmed, deletes the project along with its tasks; existing worktrees must be removed from disk before the records are deleted

### Requirement: Validate git and repo availability

System SHALL verify, when starting work on a project, that `repo_path` still exists and is a git repository.

#### Scenario: Repo directory is gone

- **WHEN** a project's `repo_path` no longer exists on disk
- **THEN** the system marks the project as unavailable and blocks creating new workspaces until the path is fixed
