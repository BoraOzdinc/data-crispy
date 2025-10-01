# Architecture Diagrams - Data Crispy AI Pipeline

## 📐 High-Level System Architecture

```mermaid
graph TB
    User[👤 User] -->|Natural Language Question| Frontend[🖥️ Next.js Frontend]
    Frontend -->|tRPC Call| Pipeline[🔄 Ask Pipeline]

    Pipeline -->|1. Select Sources| SourceSelector[📊 AI Source Selector]
    SourceSelector -->|gemini-flash-latest| GeminiFast1[⚡ Gemini Flash]

    Pipeline -->|2. Discover Schemas| SchemaDiscovery[🗂️ Schema Discovery]
    SchemaDiscovery -->|BigQuery API| BigQuery[(🏛️ BigQuery)]

    Pipeline -->|3. Generate SQL| SQLGen[🧠 ReliableSQLGenerator]
    SQLGen -->|Complexity Detection| ModelRouter{🎯 Model Router}
    ModelRouter -->|Complex| GeminiPro[💎 Gemini 2.5 Pro<br/>$3.50/1M tokens]
    ModelRouter -->|Simple| GeminiFast2[⚡ Gemini Flash<br/>$0.075/1M tokens]
    GeminiPro -->|SQL Query| SQLValidator[🛡️ SQL Validator]
    GeminiFast2 -->|SQL Query| SQLValidator

    SQLValidator -->|6 Layers| ValidationLayers[✅ Validation Layers]
    ValidationLayers -->|Pass| Pipeline
    ValidationLayers -->|Fail| Error1[❌ Block Query]

    Pipeline -->|4. Execute| BigQuery
    BigQuery -->|Results| ResultValidator[🔍 Result Validator]

    ResultValidator -->|6 Checks| QualityChecks[📊 Quality Checks]
    QualityChecks -->|Pass/Warn| Pipeline

    Pipeline -->|5. Generate Insights| InsightGen[💡 Insight Generator]
    InsightGen -->|gemini-2.5-pro| GeminiPro2[💎 Gemini 2.5 Pro]

    Pipeline -->|Response| Frontend
    Frontend -->|Display| User

    style User fill:#e1f5ff
    style GeminiPro fill:#ff6b6b
    style GeminiPro2 fill:#ff6b6b
    style GeminiFast1 fill:#51cf66
    style GeminiFast2 fill:#51cf66
    style SQLValidator fill:#ffd43b
    style ResultValidator fill:#ffd43b
    style BigQuery fill:#339af0
```

---

## 🔐 SQL Validation Flow

```mermaid
graph LR
    SQL[📝 Generated SQL] --> Syntax[1️⃣ Syntax Check]
    Syntax -->|Valid| Security[2️⃣ Security Check]
    Security -->|Safe| Access[3️⃣ Access Control]
    Access -->|Allowed| Operations[4️⃣ Operations Check]
    Operations -->|No DDL/DML| Complexity[5️⃣ Complexity Check]
    Complexity -->|Within Limits| Resources[6️⃣ Resource Limits]
    Resources -->|Add LIMIT| Sanitized[✅ Sanitized SQL]

    Syntax -->|Invalid| Fail1[❌ Syntax Error]
    Security -->|Injection| Fail2[❌ SQL Injection]
    Access -->|Forbidden| Fail3[❌ Unauthorized Table]
    Operations -->|Dangerous| Fail4[❌ Dangerous Operation]
    Complexity -->|Too Complex| Fail5[❌ Too Many JOINs/Subqueries]

    style SQL fill:#e1f5ff
    style Sanitized fill:#51cf66
    style Fail1 fill:#ff6b6b
    style Fail2 fill:#ff6b6b
    style Fail3 fill:#ff6b6b
    style Fail4 fill:#ff6b6b
    style Fail5 fill:#ff6b6b
```

---

## 🤖 LangChain Model Selection

```mermaid
graph TD
    Question[❓ User Question] --> Analyze[🔍 Analyze Complexity]

    Analyze --> Complex{Is Complex?}
    Complex -->|Multiple Sources| Primary[💎 Primary Model<br/>gemini-2.5-pro]
    Complex -->|Complex Aggregation| Primary
    Complex -->|Time Series| Primary
    Complex -->|Advanced Calc| Primary
    Complex -->|No| Fast[⚡ Fast Model<br/>gemini-flash-latest]

    Primary --> Try1[Try Generate SQL]
    Fast --> Try1

    Try1 --> Success1{Success?}
    Success1 -->|Yes| Return1[✅ Return SQL]
    Success1 -->|No| Fallback[🔄 Try Fallback Model<br/>gemini-flash-latest]

    Fallback --> Try2[Try Generate SQL]
    Try2 --> Success2{Success?}
    Success2 -->|Yes| Return2[✅ Return SQL]
    Success2 -->|No| DirectAPI[🔄 Try Direct API<br/>Legacy Gemini]

    DirectAPI --> Try3[Try Generate SQL]
    Try3 --> Success3{Success?}
    Success3 -->|Yes| Return3[✅ Return SQL]
    Success3 -->|No| Fail[❌ All Models Failed]

    style Question fill:#e1f5ff
    style Primary fill:#ff6b6b
    style Fast fill:#51cf66
    style Fallback fill:#ffd43b
    style DirectAPI fill:#868e96
    style Return1 fill:#51cf66
    style Return2 fill:#51cf66
    style Return3 fill:#51cf66
    style Fail fill:#ff6b6b
```

---

## 📊 Result Validation Flow

```mermaid
graph TB
    Results[📊 Query Results] --> Size[1️⃣ Size Validation]

    Size --> SizeCheck{Size?}
    SizeCheck -->|0 rows| Warn1[⚠️ Empty Results<br/>Severity: MEDIUM]
    SizeCheck -->|1 row| Warn2[ℹ️ Single Row<br/>Severity: LOW]
    SizeCheck -->|>100K rows| Warn3[🚨 Very Large<br/>Severity: HIGH]
    SizeCheck -->|Normal| Quality[2️⃣ Data Quality]

    Quality --> QualityCheck{Quality?}
    QualityCheck -->|>50% nulls| Warn4[⚠️ Null-Heavy<br/>Severity: MEDIUM]
    QualityCheck -->|Duplicates| Warn5[⚠️ Duplicates<br/>Severity: LOW]
    QualityCheck -->|Good| Schema[3️⃣ Schema Consistency]

    Schema --> SchemaCheck{Consistent?}
    SchemaCheck -->|Inconsistent| Warn6[⚠️ Schema Issues<br/>Severity: MEDIUM]
    SchemaCheck -->|Yes| Historical[4️⃣ Historical Check]

    Historical --> HistCheck{Has History?}
    HistCheck -->|No| Statistical[5️⃣ Statistical Check]
    HistCheck -->|Yes| Compare{Anomaly?}
    Compare -->|10x spike| Warn7[🚨 Row Count Anomaly<br/>Severity: HIGH]
    Compare -->|2x range| Warn8[⚠️ Value Range Anomaly<br/>Severity: MEDIUM]
    Compare -->|Normal| Statistical

    Statistical --> StatCheck{Outliers?}
    StatCheck -->|>5% outliers| Warn9[ℹ️ Statistical Outliers<br/>Severity: LOW]
    StatCheck -->|Normal| Context[6️⃣ Context Check]

    Context --> ContextCheck{Relevant?}
    ContextCheck -->|Missing date field| Warn10[⚠️ Missing Date Field<br/>Severity: MEDIUM]
    ContextCheck -->|Too many rows for agg| Warn11[⚠️ Aggregation Issue<br/>Severity: MEDIUM]
    ContextCheck -->|Yes| Valid[✅ Validation Complete]

    Warn1 --> Collect[📋 Collect Warnings]
    Warn2 --> Collect
    Warn3 --> Collect
    Warn4 --> Collect
    Warn5 --> Collect
    Warn6 --> Collect
    Warn7 --> Collect
    Warn8 --> Collect
    Warn9 --> Collect
    Warn10 --> Collect
    Warn11 --> Collect

    Collect --> Severity{Max Severity?}
    Severity -->|HIGH| HighAlert[🚨 Critical Alert]
    Severity -->|MEDIUM| MediumWarn[⚠️ Warning]
    Severity -->|LOW| LowInfo[ℹ️ Info]

    Valid --> UpdateStats[💾 Update Historical Stats]

    style Results fill:#e1f5ff
    style Valid fill:#51cf66
    style Warn3 fill:#ff6b6b
    style Warn7 fill:#ff6b6b
    style HighAlert fill:#ff6b6b
    style Warn1 fill:#ffd43b
    style Warn4 fill:#ffd43b
    style Warn6 fill:#ffd43b
    style Warn8 fill:#ffd43b
    style Warn10 fill:#ffd43b
    style Warn11 fill:#ffd43b
    style MediumWarn fill:#ffd43b
    style Warn2 fill:#94d82d
    style Warn5 fill:#94d82d
    style Warn9 fill:#94d82d
    style LowInfo fill:#94d82d
```

---

## 💰 Cost Optimization Model

```mermaid
graph LR
    Questions[📬 100 Questions] --> Route{Model Router}

    Route -->|40 Complex| Expensive[💎 Gemini 2.5 Pro<br/>$3.50 per 1M tokens]
    Route -->|60 Simple| Cheap[⚡ Gemini Flash<br/>$0.075 per 1M tokens]

    Expensive --> Cost1[$0.14<br/>40 × 1K tokens × $3.50/1M]
    Cheap --> Cost2[$0.0045<br/>60 × 1K tokens × $0.075/1M]

    Cost1 --> Total[💵 Total: $0.1445]
    Cost2 --> Total

    Total --> Savings[📉 vs. All Premium: $0.35<br/>Savings: 59%]

    style Questions fill:#e1f5ff
    style Expensive fill:#ff6b6b
    style Cheap fill:#51cf66
    style Total fill:#ffd43b
    style Savings fill:#51cf66
```

---

## 🔄 Complete Request Flow

```mermaid
sequenceDiagram
    participant U as 👤 User
    participant F as 🖥️ Frontend
    participant P as 🔄 Pipeline
    participant S as 🧠 SQL Generator
    participant V as 🛡️ SQL Validator
    participant B as 🏛️ BigQuery
    participant R as 🔍 Result Validator
    participant I as 💡 Insight Gen

    U->>F: "Show top 10 customers by revenue"
    F->>P: askQuestion(message)

    Note over P: Phase 1: Source Selection
    P->>S: Select data sources (fast model)
    S-->>P: ["Customer DB"]

    Note over P: Phase 2: Schema Discovery
    P->>B: Discover schemas
    B-->>P: Schema metadata

    Note over P: Phase 3: SQL Generation
    P->>S: Generate SQL (auto model)
    S->>S: Detect complexity → Use fast model
    S-->>P: SQL query

    Note over P: Phase 4: SQL Validation
    P->>V: Validate SQL
    V->>V: 6-layer checks
    V-->>P: ✅ Sanitized SQL (with LIMIT)

    Note over P: Phase 5: Execution
    P->>B: Execute query
    B-->>P: Results (10 rows)

    Note over P: Phase 6: Result Validation
    P->>R: Validate results
    R->>R: 6 validation checks
    R-->>P: ✅ Valid (no warnings)

    Note over P: Phase 7: Insight Generation
    P->>I: Generate insights (primary model)
    I-->>P: Structured insights

    P->>P: Format as Streamdown
    P-->>F: Response with data + insights + validation
    F-->>U: Display results with charts
```

---

## 🏗️ Component Architecture

```mermaid
graph TB
    subgraph "Frontend Layer"
        UI[React Components]
        TRPCClient[tRPC Client]
    end

    subgraph "API Layer"
        TRPCRouter[tRPC Router]
        ChatRouter[Chat Router]
    end

    subgraph "Business Logic"
        Pipeline[Ask Pipeline]

        subgraph "SQL Generation"
            SQLGen[ReliableSQLGenerator]
            FewShot[Few-Shot Examples]
            ModelRouter[Model Router]
        end

        subgraph "Validation"
            SQLVal[SQLValidator]
            ResultVal[QueryResultValidator]
            HistStats[Historical Stats Cache]
        end

        subgraph "Execution"
            BigQueryClient[BigQuery Client]
            SchemaCache[Schema Cache]
        end

        subgraph "Insight Generation"
            InsightGen[Insight Generator]
            StreamdownFormatter[Streamdown Formatter]
        end
    end

    subgraph "External Services"
        Gemini[Google Gemini API]
        BigQuery[(BigQuery)]
    end

    UI --> TRPCClient
    TRPCClient --> TRPCRouter
    TRPCRouter --> ChatRouter
    ChatRouter --> Pipeline

    Pipeline --> SQLGen
    SQLGen --> FewShot
    SQLGen --> ModelRouter
    ModelRouter --> Gemini

    Pipeline --> SQLVal
    Pipeline --> ResultVal
    ResultVal --> HistStats

    Pipeline --> BigQueryClient
    BigQueryClient --> SchemaCache
    BigQueryClient --> BigQuery

    Pipeline --> InsightGen
    InsightGen --> Gemini
    InsightGen --> StreamdownFormatter

    style UI fill:#e1f5ff
    style Gemini fill:#ff6b6b
    style BigQuery fill:#339af0
    style SQLVal fill:#ffd43b
    style ResultVal fill:#ffd43b
    style Pipeline fill:#51cf66
```

---

## 📈 Data Flow with Historical Learning

```mermaid
graph TD
    Query1[Query 1] --> Execute1[Execute]
    Execute1 --> Results1[1,000 rows]
    Results1 --> Validate1[Validate]
    Validate1 --> Update1[Update Historical Stats]
    Update1 --> Stats[📊 Historical Stats<br/>avgRowCount: 1,000<br/>typicalRanges: {...}]

    Query2[Query 2<br/>Same Schema] --> Execute2[Execute]
    Execute2 --> Results2[12,000 rows]
    Results2 --> Validate2[Validate with History]
    Validate2 --> Compare[Compare to Stats]
    Compare --> Alert[🚨 Anomaly Detected<br/>12x higher than avg]
    Alert --> Warn[Generate Warning]

    Query3[Query 3] --> Execute3[Execute]
    Execute3 --> Results3[1,100 rows]
    Results3 --> Validate3[Validate with History]
    Validate3 --> Compare2[Compare to Stats]
    Compare2 --> Normal[✅ Within Normal Range]
    Normal --> Update2[Update Stats]
    Update2 --> Stats

    style Stats fill:#e1f5ff
    style Alert fill:#ff6b6b
    style Normal fill:#51cf66
```

---

## 🎯 Model Selection Decision Tree

```mermaid
graph TD
    Start[Incoming Question] --> HasMulti{Contains:<br/>multiple, compare,<br/>versus, across?}

    HasMulti -->|Yes| Primary[Use Primary Model<br/>💎 gemini-2.5-pro]
    HasMulti -->|No| HasAgg{Contains:<br/>average...sum,<br/>complex aggregation?}

    HasAgg -->|Yes| Primary
    HasAgg -->|No| HasTrend{Contains:<br/>trend, over time,<br/>daily, weekly?}

    HasTrend -->|Yes| Primary
    HasTrend -->|No| HasCalc{Contains:<br/>calculate, compute,<br/>derive?}

    HasCalc -->|Yes| Primary
    HasCalc -->|No| Fast[Use Fast Model<br/>⚡ gemini-flash-latest]

    Primary --> Estimate1[Est. Cost: $0.0035<br/>per 1K tokens]
    Fast --> Estimate2[Est. Cost: $0.000075<br/>per 1K tokens]

    style Start fill:#e1f5ff
    style Primary fill:#ff6b6b
    style Fast fill:#51cf66
    style Estimate1 fill:#ffd43b
    style Estimate2 fill:#94d82d
```

---

## 🔄 Error Recovery Flow

```mermaid
graph LR
    Request[SQL Generation Request] --> Try1[Try Primary Model]

    Try1 --> Check1{Success?}
    Check1 -->|Yes| Return1[✅ Return SQL]
    Check1 -->|No| Log1[📝 Log Error]

    Log1 --> Try2[Try Fallback Model]
    Try2 --> Check2{Success?}
    Check2 -->|Yes| Return2[✅ Return SQL]
    Check2 -->|No| Log2[📝 Log Error]

    Log2 --> Try3[Try Direct API]
    Try3 --> Check3{Success?}
    Check3 -->|Yes| Return3[✅ Return SQL]
    Check3 -->|No| Log3[📝 Log All Errors]

    Log3 --> Fail[❌ Throw Error:<br/>All models failed]

    style Request fill:#e1f5ff
    style Return1 fill:#51cf66
    style Return2 fill:#51cf66
    style Return3 fill:#51cf66
    style Fail fill:#ff6b6b
```

---

## 📊 Monitoring Dashboard Layout

```mermaid
graph TB
    Dashboard[📊 Monitoring Dashboard]

    Dashboard --> Section1[💰 Cost Metrics]
    Section1 --> Cost1[Total Daily Cost]
    Section1 --> Cost2[Cost per Query]
    Section1 --> Cost3[Model Distribution]

    Dashboard --> Section2[⚡ Performance Metrics]
    Section2 --> Perf1[Avg Query Latency]
    Section2 --> Perf2[P95 Query Latency]
    Section2 --> Perf3[Validation Overhead]

    Dashboard --> Section3[✅ Quality Metrics]
    Section3 --> Qual1[SQL Validation Pass Rate]
    Section3 --> Qual2[Result Validation Warnings]
    Section3 --> Qual3[Fallback Frequency]

    Dashboard --> Section4[🚨 Alerts]
    Section4 --> Alert1[High Severity Warnings]
    Section4 --> Alert2[Cost Budget Exceeded]
    Section4 --> Alert3[High Fallback Rate]

    style Dashboard fill:#e1f5ff
    style Section1 fill:#ffd43b
    style Section2 fill:#51cf66
    style Section3 fill:#94d82d
    style Section4 fill:#ff6b6b
```

---

## 🗺️ System Integration Map

```mermaid
graph TB
    subgraph "User Interface"
        Web[Web App]
        Chat[Chat Interface]
    end

    subgraph "Data Crispy Platform"
        API[Next.js API]
        Auth[NextAuth]
        Pipeline[Ask Pipeline]

        subgraph "Core Components"
            SQL[SQL Generator]
            Validator[Validators]
            Executor[Query Executor]
        end
    end

    subgraph "External APIs"
        GeminiAPI[Google Gemini API]
        BigQueryAPI[BigQuery API]
    end

    subgraph "Data Sources"
        BQ[(BigQuery<br/>Warehouses)]
        OAuth[OAuth Credentials]
    end

    subgraph "Monitoring"
        LangSmith[LangSmith<br/>Optional]
        Logs[Application Logs]
    end

    Web --> Chat
    Chat --> API
    API --> Auth
    Auth --> Pipeline

    Pipeline --> SQL
    Pipeline --> Validator
    Pipeline --> Executor

    SQL --> GeminiAPI
    Executor --> BigQueryAPI
    BigQueryAPI --> BQ
    Auth --> OAuth

    SQL -.->|Optional| LangSmith
    Pipeline --> Logs

    style Web fill:#e1f5ff
    style GeminiAPI fill:#ff6b6b
    style BQ fill:#339af0
    style Validator fill:#ffd43b
    style LangSmith fill:#868e96
```

---

## 📝 Notes

- **Green nodes** (🟢): Cost-effective, fast operations
- **Red nodes** (🔴): Expensive operations, errors, high-severity issues
- **Yellow nodes** (🟡): Validation/security layers, medium-severity warnings
- **Blue nodes** (🔵): Data storage, external services
- **Gray nodes** (⚪): Optional components

---

**To view these diagrams:**

1. **GitHub/GitLab:** Automatically rendered in markdown preview
2. **VS Code:** Install "Markdown Preview Mermaid Support" extension
3. **Online:** Copy to https://mermaid.live/

---

**Version:** 1.0.0  
**Last Updated:** 2025-01-01  
**Status:** ✅ Production Ready
