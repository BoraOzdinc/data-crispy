# SQL Validation System

## Overview

The SQL validation system is a multi-layer security framework that validates and sanitizes all AI-generated SQL queries before execution. It protects against SQL injection, unauthorized data access, and resource exhaustion attacks.

## Architecture

### Validation Layers

1. **Syntax Validation** - Basic SQL syntax checks
2. **Security Analysis** - SQL injection pattern detection
3. **Access Control** - Table whitelist enforcement
4. **Operation Filtering** - Block dangerous DDL/DML operations
5. **Complexity Analysis** - Performance warnings
6. **Resource Limits** - Automatic query limits

### Components

```typescript
class SQLValidator {
  private parser = new Parser();
  private readonly MAX_QUERY_LIMIT = 100000;
  private readonly DEFAULT_QUERY_LIMIT = 10000;

  async validateSQL(
    sql: string,
    allowedTables: string[],
    projectId: string,
    schemaName: string,
  ): Promise<SQLValidationResult>;
}
```

## Validation Process

### 1. Syntax Validation

Checks for:

- Empty queries
- Balanced parentheses
- Balanced backticks
- SQL injection patterns (e.g., `; DROP TABLE`)
- Suspicious comments

**Example - Rejected Query:**

```sql
SELECT * FROM users; DROP TABLE users; -- malicious
```

**Error:** "Query contains potentially malicious patterns"

### 2. SQL Parsing

Uses `node-sql-parser` to parse SQL into an Abstract Syntax Tree (AST):

```typescript
const ast = this.parser.astify(sql, { database: "BigQuery" });
```

If parsing fails, the query is immediately rejected.

### 3. Table Whitelist Enforcement

Only allows access to tables in the user's connected schemas:

```typescript
const allowedTables = ["users", "orders", "analytics"];
const fullyQualified = allowedTables.map(
  (t) => `${projectId}.${schemaName}.${t}`,
);
```

**Example - Rejected Query:**

```sql
SELECT * FROM `project.schema.admin_secrets`
```

**Error:** "Unauthorized tables detected: admin_secrets"

### 4. Dangerous Operation Detection

Blocks all DDL and DML operations:

- `CREATE` - Creating new tables/views
- `DROP` - Dropping tables/views
- `ALTER` - Modifying schema
- `INSERT` - Inserting data
- `UPDATE` - Updating data
- `DELETE` - Deleting data
- `TRUNCATE` - Truncating tables
- `GRANT` - Granting permissions
- `REVOKE` - Revoking permissions

**Example - Rejected Query:**

```sql
DELETE FROM users WHERE active = false
```

**Error:** "Dangerous operation detected: DELETE"

### 5. Complexity Analysis

Provides performance warnings for:

- **Deep Nesting** (>5 levels) - "Query has deep nesting"
- **Many Joins** (>10) - "Query contains 12 joins, which may impact performance"
- **Many Subqueries** (>5) - "Query contains 8 subqueries, consider optimizing with CTEs"

### 6. Resource Limits

Automatically enforces query limits:

```typescript
// Missing LIMIT - adds default
SELECT * FROM users
// ↓
SELECT * FROM users
LIMIT 10000

// Excessive LIMIT - caps to maximum
SELECT * FROM users LIMIT 999999
// ↓
SELECT * FROM users LIMIT 100000
```

## Integration

### In the Chat Router

```typescript
async function generateSQL(genAI, question, sourceSchemas, projectId) {
  // ... AI generates SQL ...

  // SECURITY: Validate the generated SQL
  const allowedTables = schemas.map((t) => t.tableName);
  const validationResult = await sqlValidator.validateSQL(
    flexibleSql,
    allowedTables,
    projectId,
    schemaName,
  );

  if (!validationResult.isValid) {
    throw new SQLValidationError(
      `Generated query failed security validation: ${validationResult.errors.join(", ")}`,
    );
  }

  if (validationResult.warnings.length > 0) {
    console.warn(`SQL validation warnings:`, validationResult.warnings);
  }

  // Use the sanitized SQL
  return { source, query: validationResult.sanitized, schemaName };
}
```

### Error Handling

```typescript
export const chatRouter = createTRPCRouter({
  ask: protectedProcedure
    .input(z.object({ message: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await runAskPipeline(ctx.db, ctx.session.user.id, input.message);
      } catch (error) {
        if (error instanceof SQLValidationError) {
          throw new Error(`Security validation failed: ${error.message}`);
        }
        // ... other error handling
      }
    }),
});
```

## Validation Results

### Success Response

```typescript
{
  isValid: true,
  errors: [],
  sanitized: "SELECT * FROM `project.schema.users` WHERE active = true LIMIT 10000",
  warnings: []
}
```

### Failure Response

```typescript
{
  isValid: false,
  errors: [
    "Unauthorized tables detected: admin_secrets",
    "Dangerous operation detected: DROP"
  ],
  sanitized: "",
  warnings: []
}
```

### Success with Warnings

```typescript
{
  isValid: true,
  errors: [],
  sanitized: "SELECT u.*, o.* FROM ... (12 joins) ... LIMIT 10000",
  warnings: [
    "Query contains 12 joins, which may impact performance"
  ]
}
```

## Security Benefits

### 1. SQL Injection Prevention

- Blocks multiple statements
- Detects comment-based attacks
- Validates parentheses balance
- Parses SQL to detect malicious patterns

### 2. Data Access Control

- Enforces per-user table whitelist
- Validates fully-qualified table names
- Prevents cross-schema access
- Blocks INFORMATION_SCHEMA queries

### 3. Data Integrity Protection

- Blocks all write operations
- Prevents schema modifications
- Disallows stored procedure execution
- Restricts to SELECT queries only

### 4. Resource Protection

- Enforces maximum row limits
- Caps large result sets
- Warns about complex queries
- Monitors query complexity

## Testing

### Valid Query Examples

```sql
-- ✅ Simple SELECT
SELECT * FROM `project.schema.users`

-- ✅ With WHERE clause
SELECT id, name FROM `project.schema.users` WHERE created_at > '2024-01-01'

-- ✅ With JOIN
SELECT u.name, o.total
FROM `project.schema.users` u
JOIN `project.schema.orders` o ON u.id = o.user_id

-- ✅ With aggregation
SELECT COUNT(*) as total, AVG(amount) as avg_amount
FROM `project.schema.orders`
WHERE status = 'completed'
GROUP BY user_id
```

### Invalid Query Examples

```sql
-- ❌ SQL Injection
SELECT * FROM users; DROP TABLE users;
Error: "Query contains potentially malicious patterns"

-- ❌ Unauthorized table
SELECT * FROM `project.schema.admin_data`
Error: "Unauthorized tables detected: admin_data"

-- ❌ Dangerous operation
DELETE FROM users WHERE inactive = true
Error: "Dangerous operation detected: DELETE"

-- ❌ Schema modification
CREATE TABLE new_table (id INT64)
Error: "Dangerous operation detected: CREATE"

-- ❌ Unbalanced syntax
SELECT * FROM users WHERE (name = 'test'
Error: "Unbalanced parentheses in query"
```

## Performance Considerations

### Query Parsing

- **Cache Duration**: Schema metadata cached for 5 minutes
- **Parser**: Fast AST-based validation using `node-sql-parser`
- **Overhead**: ~5-20ms per query validation

### Optimization Tips

1. **Keep Queries Simple** - Avoid excessive joins
2. **Use CTEs** - Instead of nested subqueries
3. **Add Filters** - Reduce result set size
4. **Explicit Limits** - Define reasonable LIMIT clauses

## Monitoring

### Validation Logs

```typescript
console.log("[AskPipeline] Generated SQL queries", {
  totalQueries: sqlQueries.length,
  sources: sqlQueries.map((query) => query.source),
});

// Validation failure
console.error(
  `SQL validation failed for ${schemaName}:`,
  validationResult.errors,
);

// Validation warnings
console.warn(
  `SQL validation warnings for ${schemaName}:`,
  validationResult.warnings,
);
```

### Metrics to Monitor

- Validation failure rate
- Most common validation errors
- Average validation time
- Queries with warnings
- Limit cap frequency

## Configuration

### Customizable Limits

```typescript
class SQLValidator {
  private readonly MAX_QUERY_LIMIT = 100000; // Hard limit
  private readonly DEFAULT_QUERY_LIMIT = 10000; // Default if missing
}
```

### Adjust for Your Needs

```typescript
// For smaller datasets
private readonly DEFAULT_QUERY_LIMIT = 1000;

// For larger analytics
private readonly DEFAULT_QUERY_LIMIT = 50000;
```

## Future Enhancements

### Planned Features

1. **Query Cost Estimation** - BigQuery dry-run API
2. **User-specific Limits** - Per-plan resource quotas
3. **Query Caching** - Cache identical queries
4. **Advanced Injection Detection** - ML-based pattern recognition
5. **Audit Logging** - Track all validated queries

### Integration Ideas

1. **Rate Limiting** - Per-user query limits
2. **Query Templates** - Pre-validated query patterns
3. **Result Caching** - Redis-based result cache
4. **Cost Attribution** - Track query costs per user
5. **Query Optimization** - Automatic query rewriting

## Troubleshooting

### Common Issues

**Issue**: "SQL parsing error"

- **Cause**: Unsupported BigQuery syntax
- **Solution**: Review generated SQL, adjust AI prompt

**Issue**: "Unauthorized tables detected"

- **Cause**: AI selected wrong schema
- **Solution**: Improve source selection logic

**Issue**: "Query contains potentially malicious patterns"

- **Cause**: False positive on valid query
- **Solution**: Refine injection detection patterns

**Issue**: Performance warnings on valid queries

- **Cause**: Complex but necessary query
- **Solution**: Warnings are informational, not errors

## Best Practices

1. ✅ **Always validate** AI-generated SQL before execution
2. ✅ **Log validation failures** for analysis and debugging
3. ✅ **Monitor warnings** to improve query quality
4. ✅ **Test edge cases** with various query patterns
5. ✅ **Keep whitelists updated** when schemas change
6. ✅ **Review failed validations** to refine rules
7. ✅ **Document exceptions** if you need to adjust rules

## Conclusion

The SQL validation system provides comprehensive protection against common security threats while maintaining performance and usability. By validating at multiple layers, it ensures that only safe, authorized queries are executed against your data sources.
