.PHONY: help setup dev dev-lan start format format-check lint typecheck check test test-e2e test-all wt-list wt-doctor

help: ## Show unified project commands
	@awk 'BEGIN {FS = ":.*## "; printf "Usage: make <target>\n\n"} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: ## Sync dependencies, enable git hooks, and verify environment
	npm run setup

dev: ## Start local dev server (default 127.0.0.1:30141; override with PORT=)
	npm run dev

dev-lan: ## Start dev server bound to 0.0.0.0 (override with PORT=)
	npm run dev:lan

start: ## Start production server from an existing build
	npm run start

format: ## Format changed files with Prettier
	npm run format

format-check: ## Check formatting on changed files
	npm run format:check

lint: ## Run ESLint across the repository
	npm run lint

typecheck: ## Run TypeScript type checking
	npm run typecheck

check: ## Run full verification (env + format + lint + typecheck + unit tests)
	npm run check

test: ## Run unit test suite
	npm test

test-e2e: ## Run Playwright E2E regression suite
	npm run test:e2e

test-all: ## Run unit tests + E2E + terminal E2E
	npm run test:all

wt-list: ## List git worktrees and branch assignments
	npm run wt:list

wt-doctor: ## Audit repo against the one-branch-per-worktree rule
	npm run wt:doctor
