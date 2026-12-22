/**
 * Turbopack loader for the browser copies of the Sentry packages: drops
 * tracing from the client bundle, and only from the client bundle.
 *
 * Sentry's own `removeTracing` option sets `__SENTRY_TRACING__` to false for
 * the server as well under Turbopack (it goes through `compiler.define`, which
 * covers every environment, and Next has no client-only define). That turned
 * server tracing off without a word: the sample rate said 10% and Sentry
 * received zero spans. See the rule in next.config.ts.
 */
module.exports = function sentryClientNoTracing(source) {
  return source.replace(/\b__SENTRY_TRACING__\b/g, "false");
};
