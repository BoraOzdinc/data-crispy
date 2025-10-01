# LangChain Architecture Diagram

## System Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                         DATA CRISPY                              │
│                  LangChain-Powered SQL Engine                    │
└─────────────────────────────────────────────────────────────────┘
                               │
                               ▼
                    ┌──────────────────┐
                    │  User Question   │
                    └────────┬─────────┘
                             │
                             ▼
        ┌────────────────────────────────────────┐
        │   ReliableSQLGenerator                 │
        │   ┌────────────────────────────────┐   │
        │   │ Step 1: Source Selection       │   │
        │   │   Model: gemini-flash-latest   │   │
        │   │   Time: 50-100ms               │   │
        │   └────────────┬───────────────────┘   │
        │                ▼                        │
        │   ┌────────────────────────────────┐   │
        │   │ Step 2: Complexity Detection   │   │
        │   │   - Keyword analysis           │   │
        │   │   - Pattern matching           │   │
        │   └────────────┬───────────────────┘   │
        │                ▼                        │
        │      ┌─────────┴──────────┐            │
        │      │                    │             │
        │      ▼                    ▼             │
        │  ┌────────┐          ┌────────┐        │
        │  │ Simple │          │Complex │        │
        │  │ Query  │          │ Query  │        │
        │  └───┬────┘          └───┬────┘        │
        │      │                   │              │
        │      ▼                   ▼              │
        │ ┌─────────────┐    ┌──────────────┐   │
        │ │gemini-flash │    │ gemini-2.5   │   │
        │ │  -latest    │    │    -pro      │   │
        │ │ 50-150ms    │    │ 200-500ms    │   │
        │ │ ~$0.0001    │    │ ~$0.001      │   │
        │ └──────┬──────┘    └──────┬───────┘   │
        │        │                   │            │
        │        │    On Failure     │            │
        │        │        ▼          │            │
        │        │   ┌─────────────┐ │            │
        │        │   │ FALLBACK:   │ │            │
        │        │   │gemini-flash │ │            │
        │        │   │  -latest    │ │            │
        │        │   └──────┬──────┘ │            │
        │        │          │        │             │
        │        └──────────┴────────┘             │
        │                   │                      │
        └───────────────────┼──────────────────────┘
                            ▼
                ┌────────────────────────┐
                │  Raw SQL Generated     │
                └───────────┬────────────┘
                            │
                            ▼
        ┌───────────────────────────────────────┐
        │       SQL Processing Pipeline         │
        ├───────────────────────────────────────┤
        │ 1. Enforce Day Intervals              │
        │ 2. Apply Default Date Filters         │
        │ 3. Apply Flexible Name Filters        │
        └───────────────┬───────────────────────┘
                        │
                        ▼
        ┌───────────────────────────────────────┐
        │       SQL Validation System           │
        ├───────────────────────────────────────┤
        │ ✓ Syntax Check                        │
        │ ✓ Security Analysis                   │
        │ ✓ Table Whitelist                     │
        │ ✓ Dangerous Operations                │
        │ ✓ Complexity Analysis                 │
        │ ✓ Resource Limits                     │
        └───────────────┬───────────────────────┘
                        │
                        ▼
                   Valid SQL?
                        │
            ┌───────────┴───────────┐
            │                       │
            ▼ YES                   ▼ NO
    ┌──────────────┐        ┌──────────────┐
    │  Execute in  │        │ Validation   │
    │   BigQuery   │        │    Error     │
    └──────┬───────┘        └──────────────┘
           │
           ▼
    ┌──────────────────┐
    │  Query Results   │
    └──────┬───────────┘
           │
           ▼
    ┌──────────────────────────────┐
    │  Result Aggregation          │
    │  - Combine multi-source data │
    │  - Apply filters             │
    │  - Generate summaries        │
    └──────┬───────────────────────┘
           │
           ▼
    ┌──────────────────────────────┐
    │  Insight Generation          │
    │  Model: gemini-2.5-pro       │
    │  - KPIs                      │
    │  - Charts                    │
    │  - Tables                    │
    │  - Text Analysis             │
    └──────┬───────────────────────┘
           │
           ▼
    ┌──────────────────┐
    │  User Response   │
    └──────────────────┘
```

## Model Selection Flow

```
                Question Analysis
                       │
                       ▼
    ┌──────────────────────────────────┐
    │  Complexity Pattern Matching     │
    ├──────────────────────────────────┤
    │ • compare, trend, growth         │
    │ • year over year, breakdown      │
    │ • funnel, cohort, retention      │
    │ • top N, bottom N, rank          │
    └──────────┬───────────────────────┘
               │
       ┌───────┴────────┐
       │                │
       ▼ Match          ▼ No Match
  ┌─────────┐      ┌──────────┐
  │ COMPLEX │      │  SIMPLE  │
  │  Query  │      │  Query   │
  └────┬────┘      └────┬─────┘
       │                │
       ▼                ▼
┌─────────────┐  ┌────────────┐
│ gemini-2.5  │  │gemini-flash│
│    -pro     │  │  -latest   │
└─────────────┘  └────────────┘
   Primary          Fast Model
```

## Few-Shot Learning Process

```
┌────────────────────────────────────────────┐
│        Few-Shot Prompt Template            │
├────────────────────────────────────────────┤
│                                            │
│  PREFIX: System Instructions               │
│  ┌──────────────────────────────────────┐ │
│  │ "You are a BigQuery expert..."       │ │
│  │ "Follow these principles..."         │ │
│  └──────────────────────────────────────┘ │
│                                            │
│  EXAMPLES: (3-5 high-quality examples)     │
│  ┌──────────────────────────────────────┐ │
│  │ Q: "Show me revenue for last 30 days"│ │
│  │ A: SELECT SUM(amount)...             │ │
│  │                                      │ │
│  │ Q: "Top 10 users by engagement"     │ │
│  │ A: SELECT user_id, COUNT(*)...      │ │
│  │                                      │ │
│  │ Q: "Channel performance comparison"  │ │
│  │ A: SELECT channel, SUM(views)...    │ │
│  └──────────────────────────────────────┘ │
│                                            │
│  SUFFIX: Current Context                   │
│  ┌──────────────────────────────────────┐ │
│  │ Schema: {table schemas}              │ │
│  │ Question: {user question}            │ │
│  │ SQL:                                 │ │
│  └──────────────────────────────────────┘ │
└────────────────┬───────────────────────────┘
                 │
                 ▼
          ┌──────────────┐
          │  LLM Model   │
          └──────┬───────┘
                 │
                 ▼
         Generated SQL
```

## Error Handling & Fallback Chain

```
┌─────────────────────────────────────────┐
│         PRIMARY ATTEMPT                 │
│    Model: gemini-2.5-pro                │
│    Retries: 3                           │
└───────────────┬─────────────────────────┘
                │
                ▼
           ┌─────────┐
           │Success? │
           └────┬────┘
                │
        ┌───────┴────────┐
        │                │
        ▼ YES            ▼ NO
   ┌─────────┐    ┌──────────────┐
   │ Return  │    │   FALLBACK   │
   │  SQL    │    │gemini-flash  │
   └─────────┘    │  -latest     │
                  │  Retries: 2  │
                  └──────┬───────┘
                         │
                         ▼
                    ┌─────────┐
                    │Success? │
                    └────┬────┘
                         │
                 ┌───────┴────────┐
                 │                │
                 ▼ YES            ▼ NO
            ┌─────────┐    ┌───────────────┐
            │ Return  │    │ LAST RESORT   │
            │  SQL    │    │ Original API  │
            └─────────┘    └───────┬───────┘
                                   │
                                   ▼
                              ┌─────────┐
                              │Success? │
                              └────┬────┘
                                   │
                           ┌───────┴────────┐
                           │                │
                           ▼ YES            ▼ NO
                      ┌─────────┐    ┌──────────┐
                      │ Return  │    │  Throw   │
                      │  SQL    │    │  Error   │
                      └─────────┘    └──────────┘
```

## Cost Optimization Flow

```
┌──────────────────────────────────────────┐
│         1000 Daily Queries               │
└───────────────┬──────────────────────────┘
                │
     ┌──────────┴──────────┐
     │                     │
     ▼                     ▼
┌──────────┐          ┌─────────┐
│ 60%      │          │ 30%     │
│ Simple   │          │ Medium  │
│ Queries  │          │ Queries │
│          │          │         │
│ 600 ×    │          │ 300 ×   │
│ $0.0001  │          │ $0.0001 │
│ = $0.06  │          │ = $0.03 │
└──────────┘          └─────────┘
     │                     │
     │                ┌────┴────┐
     │                │ 10%     │
     │                │ Complex │
     │                │ Queries │
     │                │         │
     │                │ 100 ×   │
     │                │ $0.001  │
     │                │ = $0.10 │
     │                └────┬────┘
     │                     │
     └──────────┬──────────┘
                │
                ▼
    ┌────────────────────────┐
    │   Total Daily Cost:    │
    │      $0.19/day         │
    │                        │
    │   vs. All Primary:     │
    │      $1.00/day         │
    │                        │
    │   Savings: 81%         │
    └────────────────────────┘
```

## Component Interaction Diagram

```
┌───────────────────────────────────────────────────────┐
│              Frontend (chat.tsx)                      │
└───────────────┬───────────────────────────────────────┘
                │
                ▼ tRPC mutation
┌───────────────────────────────────────────────────────┐
│         chatRouter (TRPC Endpoint)                    │
│  ┌─────────────────────────────────────────────────┐  │
│  │ ask: protectedProcedure                         │  │
│  │   .mutation(async ({ ctx, input }) => {        │  │
│  │     return await runAskPipeline(...)           │  │
│  │   })                                            │  │
│  └─────────────────┬───────────────────────────────┘  │
└────────────────────┼──────────────────────────────────┘
                     │
                     ▼
┌───────────────────────────────────────────────────────┐
│              runAskPipeline()                         │
│  ┌─────────────────────────────────────────────────┐  │
│  │ 1. getUserConnections()                         │  │
│  │ 2. selectSourcesWithAI() ← LangChain           │  │
│  │ 3. assessDataVolume()                           │  │
│  │ 4. discoverAndCacheSchemas()                    │  │
│  │ 5. generateSQL() ← LangChain                    │  │
│  │ 6. executeAndAggregateQueries()                 │  │
│  │ 7. generateStructuredInsights()                 │  │
│  └─────────────────┬───────────────────────────────┘  │
└────────────────────┼──────────────────────────────────┘
                     │
                     ▼
┌───────────────────────────────────────────────────────┐
│       ReliableSQLGenerator (LangChain)                │
│  ┌─────────────────────────────────────────────────┐  │
│  │ • selectSourcesWithAI()                         │  │
│  │   - Uses fastModel                              │  │
│  │   - Returns schema names                        │  │
│  │                                                  │  │
│  │ • generateSQL()                                 │  │
│  │   - Uses primaryModel or fallbackModel          │  │
│  │   - Few-shot prompting                          │  │
│  │   - Automatic fallback                          │  │
│  │   - Returns clean SQL                           │  │
│  └─────────────────┬───────────────────────────────┘  │
└────────────────────┼──────────────────────────────────┘
                     │
                     ▼
┌───────────────────────────────────────────────────────┐
│           SQLValidator (Security Layer)               │
│  ┌─────────────────────────────────────────────────┐  │
│  │ • validateSQL()                                 │  │
│  │   - Syntax validation                           │  │
│  │   - Security checks                             │  │
│  │   - Table whitelist                             │  │
│  │   - Resource limits                             │  │
│  │   - Returns sanitized SQL                       │  │
│  └─────────────────┬───────────────────────────────┘  │
└────────────────────┼──────────────────────────────────┘
                     │
                     ▼
┌───────────────────────────────────────────────────────┐
│              BigQuery Execution                       │
└───────────────────────────────────────────────────────┘
```

## Data Flow Timeline

```
Time (ms)
  0 ─┐
     │ User submits question
 50 ─┤
     │ Source selection (gemini-flash-latest)
100 ─┤
     │ Schema discovery
150 ─┤
     │ SQL generation
     │   ├─ Simple query: gemini-flash (50-150ms)
     │   └─ Complex query: gemini-2.5-pro (200-500ms)
350 ─┤
     │ SQL validation (5-20ms)
400 ─┤
     │ BigQuery execution (100-2000ms)
2000─┤
     │ Result aggregation (10-50ms)
2100─┤
     │ Insight generation (200-500ms)
2500─┤
     │ Response sent to frontend
     └─
```

---

**Legend:**

- `gemini-2.5-pro`: Powerful model for complex queries
- `gemini-flash-latest`: Fast model for simple queries & fallback
- `LangChain`: Framework managing models, prompts, and fallback
- `SQLValidator`: Security layer (SQL injection prevention)
- `BigQuery`: Google's data warehouse for query execution
