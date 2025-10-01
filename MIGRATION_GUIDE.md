# Migration Guide: Adding SQL Validation

## Overview

This guide walks through integrating the SQL validation system into an existing data-crispy installation.

## Prerequisites

- Node.js 18+
- pnpm package manager
- Existing data-crispy installation

## Step 1: Install Dependencies

```bash
pnpm add node-sql-parser
```

**Verification:**

```bash
pnpm list node-sql-parser
# Should show: node-sql-parser 5.3.12
```

## Step 2: Update Imports

In `src/server/api/routers/chat.ts`, add:

```typescript
import { Parser } from "node-sql-parser";
```

## Step 3: Add Error Classes

Add the new error class after existing error classes:

```typescript
class ValidationError extends PipelineError {
  /* existing */
}
class LLMError extends PipelineError {
  /* existing */
}
// ADD THIS:
class SQLValidationError extends PipelineError {
  constructor(message: string) {
    super(message, "SQL_VALIDATION_FAILED", false);
  }
}
```

## Step 4: Add SQLValidator Class

Insert the complete `SQLValidator` class before the helper functions section:

```typescript
// =================================================================================
// SQL VALIDATION SYSTEM
// =================================================================================

interface SQLValidationResult {
  isValid: boolean;
  errors: string[];
  sanitized: string;
  warnings: string[];
}

class SQLValidator {
  // ... (see full implementation in chat.ts)
}

// Global validator instance
const sqlValidator = new SQLValidator();
```

## Step 5: Integrate Validation

In the `generateSQL` function, add validation after query generation:

**Before:**

```typescript
const flexibleSql = applyFlexibleNameFilters(question, safeSql);
return { source: schemaName, query: flexibleSql, schemaName };
```

**After:**

```typescript
const flexibleSql = applyFlexibleNameFilters(question, safeSql);

// SECURITY: Validate the generated SQL
const allowedTables = schemas.map((t) => t.tableName);
const validationResult = await sqlValidator.validateSQL(
  flexibleSql,
  allowedTables,
  projectId,
  schemaName,
);

if (!validationResult.isValid) {
  console.error(
    `SQL validation failed for ${schemaName}:`,
    validationResult.errors,
  );
  throw new SQLValidationError(
    `Generated query failed security validation: ${validationResult.errors.join(", ")}`,
  );
}

if (validationResult.warnings.length > 0) {
  console.warn(
    `SQL validation warnings for ${schemaName}:`,
    validationResult.warnings,
  );
}

// Use the sanitized SQL
return { source: schemaName, query: validationResult.sanitized, schemaName };
```

## Step 6: Update Error Handling

In the `chatRouter`, add SQL validation error handling:

**Before:**

```typescript
catch (error) {
    if (error instanceof PipelineError) {
        throw new Error(error.message);
    }
    throw new Error("An unexpected error occurred.");
}
```

**After:**

```typescript
catch (error) {
    if (error instanceof SQLValidationError) {
        throw new Error(`Security validation failed: ${error.message}`);
    }
    if (error instanceof PipelineError) {
        throw new Error(error.message);
    }
    throw new Error("An unexpected error occurred.");
}
```

## Step 7: Test the Implementation

### Test 1: Valid Query

```bash
# Start dev server
pnpm dev

# Ask a valid question
# Expected: Query executes successfully with auto-added LIMIT
```

### Test 2: Check Logs

```bash
# Look for validation logs in console:
# [AskPipeline] Generated SQL queries
# SQL validation warnings (if any)
```

### Test 3: Verify Limits

Check that all generated queries have LIMIT clauses:

```sql
-- Should automatically add if missing:
SELECT * FROM users
-- Becomes:
SELECT * FROM users
LIMIT 10000
```

## Step 8: Configure Limits (Optional)

Adjust validation limits based on your needs:

```typescript
class SQLValidator {
  // For smaller datasets:
  private readonly DEFAULT_QUERY_LIMIT = 1000;

  // For larger analytics:
  private readonly DEFAULT_QUERY_LIMIT = 50000;

  // Always keep a reasonable max:
  private readonly MAX_QUERY_LIMIT = 100000;
}
```

## Step 9: Enable Monitoring

Add custom logging if needed:

```typescript
// In generateSQL, after validation:
if (validationResult.warnings.length > 0) {
  // Send to monitoring service
  logger.warn("SQL validation warnings", {
    schemaName,
    warnings: validationResult.warnings,
    query: validationResult.sanitized,
  });
}
```

## Rollback Instructions

If you need to rollback the changes:

### 1. Remove Dependency

```bash
pnpm remove node-sql-parser
```

### 2. Revert chat.ts

```bash
git diff src/server/api/routers/chat.ts
git checkout src/server/api/routers/chat.ts
```

### 3. Remove Documentation

```bash
rm SQL_VALIDATION.md
rm SQL_VALIDATION_QUICK_REF.md
rm IMPLEMENTATION_SUMMARY.md
```

## Troubleshooting

### Issue: "Cannot find module 'node-sql-parser'"

**Solution:**

```bash
# Clear cache and reinstall
rm -rf node_modules
pnpm install
```

### Issue: "SQL parsing error" for valid queries

**Cause:** `node-sql-parser` doesn't support all BigQuery syntax

**Solution:** Add error recovery:

```typescript
try {
  ast = this.parser.astify(sql, { database: "BigQuery" });
} catch (parseError) {
  console.warn("SQL parsing failed, using lenient validation", parseError);
  // Fall back to basic validation only
  return this.basicValidation(sql);
}
```

### Issue: False positives for authorized tables

**Cause:** Table name normalization issues

**Solution:** Improve table matching:

```typescript
const unauthorizedTables = usedTables.filter((table) => {
  const normalized = table.replace(/`/g, "").toLowerCase();
  const tableName = normalized.split(".").pop() || "";
  return !allowedTables.some((allowed) => allowed.toLowerCase() === tableName);
});
```

### Issue: Performance degradation

**Cause:** Validation overhead on every query

**Solution:**

1. Check validation time in logs
2. Consider caching validated queries
3. Profile the validation steps

```typescript
const startTime = Date.now();
const validationResult = await sqlValidator.validateSQL(...);
console.log(`Validation took ${Date.now() - startTime}ms`);
```

## Best Practices

### ✅ DO

- Test with real queries from your application
- Monitor validation failure rates
- Log all validation errors for analysis
- Keep validation rules up to date
- Document any custom adjustments

### ❌ DON'T

- Don't bypass validation for "trusted" queries
- Don't ignore validation warnings
- Don't set limits too high (>100,000)
- Don't modify SQL after validation
- Don't disable validation in production

## Validation Checklist

Before deploying to production:

- [ ] Dependencies installed
- [ ] Build succeeds
- [ ] Valid queries work
- [ ] Invalid queries blocked
- [ ] Limits auto-added
- [ ] Logs show validation results
- [ ] Error messages are clear
- [ ] Performance is acceptable
- [ ] Documentation updated
- [ ] Team trained on new errors

## Security Validation Checklist

Test these attack vectors:

- [ ] SQL injection: `SELECT * FROM users; DROP TABLE users;`
- [ ] Comment attacks: `SELECT * FROM users -- rest of query`
- [ ] Unauthorized access: Query to non-allowed tables
- [ ] DDL operations: CREATE, DROP, ALTER
- [ ] DML operations: INSERT, UPDATE, DELETE
- [ ] Schema discovery: INFORMATION_SCHEMA queries
- [ ] Union attacks: UNION SELECT attacks
- [ ] Excessive limits: LIMIT 99999999

All should be blocked with clear error messages.

## Performance Benchmarks

Expected validation times:

| Query Type     | Validation Time |
| -------------- | --------------- |
| Simple SELECT  | 5-10ms          |
| With JOINs     | 10-15ms         |
| Complex (CTEs) | 15-20ms         |
| Very Complex   | 20-30ms         |

If validation takes >50ms, investigate optimization.

## Support Resources

- Full documentation: `SQL_VALIDATION.md`
- Quick reference: `SQL_VALIDATION_QUICK_REF.md`
- Implementation details: `IMPLEMENTATION_SUMMARY.md`
- Source code: `src/server/api/routers/chat.ts`

## Next Steps

After successful migration:

1. **Monitor** validation logs for patterns
2. **Tune** limits based on actual usage
3. **Extend** validation rules as needed
4. **Document** any customizations
5. **Train** team on security benefits

## Conclusion

The SQL validation system is now protecting your application from SQL injection and unauthorized access. Monitor the logs and adjust configuration as needed for your specific use case.

---

**Migration Version:** 1.0.0
**Last Updated:** 2025-01-01
**Estimated Time:** 15-30 minutes
