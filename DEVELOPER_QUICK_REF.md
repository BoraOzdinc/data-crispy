# Developer Quick Reference - Data Crispy AI Pipeline

## 🚀 Quick Start

```bash
# Install dependencies
pnpm install

# Set environment variable
export GOOGLE_GENERATIVE_AI_API_KEY=your_key_here

# Run development server
pnpm dev

# Build for production
pnpm build
```

---

## 📋 System Components Cheat Sheet

### 1. SQL Validation

**File:** `src/server/api/routers/chat.ts` (SQLValidator class)

**Usage:**

```typescript
const sqlValidator = new SQLValidator();
const result = sqlValidator.validate(sqlQuery, {
  allowedTables: ["users", "orders"],
});

if (!result.isValid) {
  throw new Error(result.error);
}
// Use result.sanitizedSQL (has LIMIT added if needed)
```

**What It Checks:**

- ✅ Syntax (node-sql-parser AST)
- ✅ SQL injection patterns
- ✅ Table whitelist access
- ✅ Dangerous operations (DROP, DELETE, etc.)
- ✅ Complexity (JOINs, subqueries)
- ✅ Resource limits (auto-adds LIMIT)

**Time:** <5ms

---

### 2. LangChain SQL Generator

**File:** `src/server/api/routers/chat.ts` (ReliableSQLGenerator class)

**Usage:**

```typescript
const sqlGenerator = new ReliableSQLGenerator(apiKey);
const sql = await sqlGenerator.generateSQL({
  question: "Show top 10 customers by revenue",
  schema: schemaInfo,
  dataSourceName: "Customer DB",
  model: "auto", // or "primary" | "fast"
});
```

**Models:**

- **primary:** `gemini-2.5-pro` (complex queries, $3.50/1M tokens)
- **fast:** `gemini-flash-latest` (simple queries, $0.075/1M tokens)
- **auto:** Automatically selects based on complexity

**Fallback Chain:**

1. Try primary/fast model
2. Try fallback model (gemini-flash-latest)
3. Try original direct API

**Time:** 2-5 seconds

---

### 3. Result Validation

**File:** `src/server/api/routers/chat.ts` (QueryResultValidator class)

**Usage:**

```typescript
const resultValidator = new QueryResultValidator();
const validation = resultValidator.validateResults(queryResults, {
  question: userQuestion,
  schemaName: "customer_db",
  historicalStats: resultValidator.getHistoricalStats("customer_db"),
});

if (!validation.isValid) {
  console.warn("Warnings:", validation.warnings);
  console.warn("Severity:", validation.severity);
  console.warn("Recommendations:", validation.recommendations);
}
```

**What It Checks:**

- ✅ Size (0, 1, >50K, >100K rows)
- ✅ Data quality (nulls, duplicates)
- ✅ Schema consistency
- ✅ Historical anomalies (10x spike)
- ✅ Statistical outliers (3σ)
- ✅ Context relevance

**Time:** 5-20ms

---

## 🔧 Configuration

### Validation Thresholds

```typescript
// In SQLValidator class
private readonly MAX_JOINS = 5;
private readonly MAX_SUBQUERIES = 3;
private readonly MAX_RESULTS = 10000;  // Default LIMIT

// In QueryResultValidator class
private readonly MAX_SAFE_RESULTS = 100000;
private readonly ANOMALY_MULTIPLIER = 10;
private readonly RANGE_DEVIATION_THRESHOLD = 2;
```

### Model Selection

```typescript
// In ReliableSQLGenerator.determineModel()
function isComplex(question: string): boolean {
  return (
    /multiple|compare|versus|vs|across/i.test(question) ||
    /average.*sum|sum.*average/i.test(question) ||
    /trend|over time|daily|weekly|monthly/i.test(question) ||
    /calculate|compute|derive/i.test(question)
  );
}
```

---

## 📊 API Response Format

```typescript
interface AskPipelineResponse {
  streamdown: string; // Formatted markdown with tables/charts
  insights: {
    type: string;
    summary: string;
    data?: unknown;
  }[];
  data: Record<string, unknown>[]; // Raw query results
  validation: {
    isValid: boolean;
    warnings: string[];
    severity: "low" | "medium" | "high";
    recommendations: string[];
  };
}
```

---

## 🐛 Common Issues & Fixes

### Issue: "SQL validation failed"

**Cause:** Query violates security rules

**Fix:**

```typescript
// Check specific error
console.log(result.error);

// Common fixes:
// 1. Add table to whitelist
allowedTables: ["your_table"];

// 2. Remove dangerous operations
// No DROP, DELETE, TRUNCATE

// 3. Simplify query
// Max 5 JOINs, 3 subqueries
```

---

### Issue: "Model selection failing"

**Cause:** API key or rate limits

**Fix:**

```bash
# Check API key
echo $GOOGLE_GENERATIVE_AI_API_KEY

# Check rate limits in Google AI Studio
# https://aistudio.google.com/

# Use fallback only temporarily
model: "fast"
```

---

### Issue: Too many validation warnings

**Cause:** Thresholds too strict

**Fix:**

```typescript
// Increase thresholds
const MAX_SAFE_RESULTS = 500000;
const ANOMALY_MULTIPLIER = 20;

// Or clear historical stats
resultValidator.clearHistoricalStats();
```

---

## 📈 Monitoring Checklist

Daily:

- [ ] Check high-severity validation warnings
- [ ] Review model distribution (should be 60%+ fast model)
- [ ] Monitor fallback frequency (<5%)
- [ ] Check LLM costs vs. budget

Weekly:

- [ ] Review validation false positives
- [ ] Analyze query performance (P95, P99)
- [ ] Update historical stats if data patterns changed
- [ ] Review few-shot examples for improvement

Monthly:

- [ ] Tune validation thresholds based on patterns
- [ ] Update documentation with new learnings
- [ ] Review cost optimization opportunities
- [ ] Plan enhancements based on user feedback

---

## 🧪 Testing

### Test SQL Validation

```typescript
// Valid query
const result1 = sqlValidator.validate(
  "SELECT * FROM users WHERE status = 'active'",
  { allowedTables: ["users"] },
);
console.assert(result1.isValid === true);

// SQL injection attempt
const result2 = sqlValidator.validate(
  "SELECT * FROM users WHERE id = '1' OR '1'='1'",
  { allowedTables: ["users"] },
);
console.assert(result2.isValid === false);

// Dangerous operation
const result3 = sqlValidator.validate("DROP TABLE users", {
  allowedTables: ["users"],
});
console.assert(result3.isValid === false);
```

### Test LangChain Generator

```typescript
// Simple question → fast model
const sql1 = await sqlGenerator.generateSQL({
  question: "Show all users",
  schema: testSchema,
  model: "auto",
});
// Should use gemini-flash-latest

// Complex question → primary model
const sql2 = await sqlGenerator.generateSQL({
  question: "Compare daily revenue trends across regions",
  schema: testSchema,
  model: "auto",
});
// Should use gemini-2.5-pro
```

### Test Result Validation

```typescript
// Empty results
const validation1 = resultValidator.validateResults([], {
  question: "Show orders",
  schemaName: "test",
});
console.assert(validation1.severity === "medium");

// Large results
const largeData = Array(200000).fill({ id: 1 });
const validation2 = resultValidator.validateResults(largeData, {
  question: "Show orders",
  schemaName: "test",
});
console.assert(validation2.severity === "high");
```

---

## 📞 Emergency Contacts

### System Down

1. Check API key validity
2. Review error logs
3. Try disabling validation temporarily
4. Contact DevOps team

### High Costs

1. Check model distribution
2. Review query volume
3. Tune complexity detection
4. Consider rate limiting

### Bad Results

1. Review validation warnings
2. Check SQL generated
3. Test with direct BigQuery
4. Verify schema discovery

---

## 🔗 Documentation Links

| Document                                                   | Purpose                  |
| ---------------------------------------------------------- | ------------------------ |
| [COMPLETE_SYSTEM_OVERVIEW.md](COMPLETE_SYSTEM_OVERVIEW.md) | Full system architecture |
| [SQL_VALIDATION.md](SQL_VALIDATION.md)                     | SQL security details     |
| [LANGCHAIN_IMPLEMENTATION.md](LANGCHAIN_IMPLEMENTATION.md) | LangChain setup guide    |
| [LANGCHAIN_QUICK_REF.md](LANGCHAIN_QUICK_REF.md)           | LangChain code examples  |
| [RESULT_VALIDATION.md](RESULT_VALIDATION.md)               | Result validation guide  |

---

## 💡 Pro Tips

1. **Use 'auto' model selection** - Let the system decide based on complexity
2. **Monitor validation warnings** - They catch real issues
3. **Cache historical stats** - Improves anomaly detection
4. **Log everything** - Makes debugging much easier
5. **Test with real data** - Synthetic tests miss edge cases
6. **Adjust thresholds gradually** - Big changes cause issues
7. **Enable LangSmith** - Great for debugging LLM issues
8. **Review few-shot examples regularly** - Keep them relevant

---

## 🎯 Quick Wins

**Reduce Costs:**

```typescript
// Make complexity detection stricter
function isComplex(question: string): boolean {
  // Require multiple signals
  const signals = [
    /multiple|compare|versus/i.test(question),
    /trend|over time/i.test(question),
    /calculate|compute/i.test(question),
  ];
  return signals.filter(Boolean).length >= 2; // Need 2+ signals
}
```

**Reduce False Positives:**

```typescript
// Increase validation thresholds
const MAX_SAFE_RESULTS = 500000; // Up from 100k
const ANOMALY_MULTIPLIER = 20; // Up from 10
```

**Improve Response Time:**

```typescript
// Use fast model by default
model: "fast";

// Or skip validation in dev
if (process.env.NODE_ENV === "development") {
  return { isValid: true, sanitizedSQL: sql };
}
```

---

**Status:** ✅ Production Ready  
**Version:** 1.0.0  
**Last Updated:** 2025-01-01

---

_Keep this card handy while developing! 📌_
