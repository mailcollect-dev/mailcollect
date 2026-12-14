// backend/src/core — domain kernel: event bus, config, rules/filters engine.
export { InProcessEventBus, createEventBus, type CoreLogger } from './eventbus.js'
export { loadConfig, parseEnv, ConfigError } from './config.js'
export {
  DefaultRulesEngine, createRulesEngine, type RulesEngineOptions,
  matchesCondition, matchesGroup, fieldValues, compilePattern,
  targetUserIds, targetsEntity, isVisibleTo, type Viewer,
  planFilters, type FilterPlan, computeFilterEffect, type FilterEffect,
  BOOTSTRAP_ANONYMOUS_RULE_ID, seedAnonymousAllowRule, restrictAnonymousSeedRule, disableRule,
  type GroupMembershipResolver,
} from './rules.js'
