import { z } from "zod";

export const chatResponseSchema = z.object({
  msgText: z.string().describe("Friendly, conversational summary in business terms"),
  data: z.array(
    z.object({
      dataType: z.string().describe("e.g. bar_chart_data, line_chart_data, pie_chart_data, table_data"),
      chartTitle: z.string().describe("Descriptive title for the visualization"),
      data: z.array(z.record(z.unknown())).describe("Array of data records"),
    }),
  ).default([]),
  generatedInsights: z.string().default("").describe("Deep analysis with trends, anomalies, and actionable recommendations"),
  chatTitle: z.string().optional().describe("Concise title for the FIRST message in a new chat only"),
});

export type ParsedChatResponse = z.infer<typeof chatResponseSchema>;

export function parseChatResponse(rawText: string): ParsedChatResponse {
  // Clean markdown code blocks
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```json")) {
    cleaned = cleaned.replace(/^```json\s*/, "").replace(/\s*```$/, "");
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```\s*/, "").replace(/\s*```$/, "");
  }

  // Try direct JSON parse
  try {
    const parsed: unknown = JSON.parse(cleaned);
    const result = chatResponseSchema.safeParse(parsed);
    if (result.success) return result.data;
  } catch {
    // Fall through to extraction
  }

  // Try extracting JSON from text
  const jsonMatch = /\{[\s\S]*\}/u.exec(cleaned);
  if (jsonMatch) {
    try {
      const parsed: unknown = JSON.parse(jsonMatch[0]);
      const result = chatResponseSchema.safeParse(parsed);
      if (result.success) return result.data;
    } catch {
      // Fall through to fallback
    }
  }

  // Fallback: treat entire text as msgText
  return {
    msgText: rawText,
    data: [],
    generatedInsights: "",
  };
}
