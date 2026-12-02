package kr.dmu.hospital.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class OpenAiWebSearchTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @SuppressWarnings("unchecked")
    @Test
    void webSearchRequiresRealToolUseIncludesCitationsAndKeepsBoundedTimeAndCost() {
        OpenAiClient ai = spy(new OpenAiClient(mapper, "test-only-never-sent", "gpt-6.1-sol", "xhigh"));
        doReturn(mapper.valueToTree(Map.of("status", "completed")))
            .when(ai)
            .request(anyMap(), eq(45));
        ai.webSearch("Only official public information", "{\"specialty\":\"갑상선암\",\"region\":\"서울\"}");
        ArgumentCaptor<Map<String, Object>> captured = ArgumentCaptor.forClass(Map.class);
        verify(ai).request(captured.capture(), eq(45));
        Map<String, Object> body = captured.getValue();
        assertEquals("gpt-6.1-sol", body.get("model"));
        assertEquals(Map.of("effort", "xhigh"), body.get("reasoning"));
        assertEquals("required", body.get("tool_choice"));
        assertEquals(false, body.get("store"));
        assertEquals(2, body.get("max_tool_calls"));
        assertEquals(2600, body.get("max_output_tokens"));
        assertEquals(List.of("web_search_call.action.sources"), body.get("include"));
        assertEquals("web_search", ((List<Map<String, Object>>) body.get("tools")).getFirst().get("type"));
        assertEquals(true, ((List<Map<String, Object>>) body.get("tools")).getFirst().get("external_web_access"));
        assertFalse(body.toString().contains("test-only-never-sent"));
    }

    @Test
    void originalStructuredMethodStillUsesStrictSchemaAndThirtyFiveSecondBudget() {
        OpenAiClient ai = spy(new OpenAiClient(mapper, "test-only-never-sent", "gpt-6.1-sol", "xhigh"));
        doReturn(
            mapper.valueToTree(
                Map.of(
                    "status",
                    "completed",
                    "output",
                    List.of(
                        Map.of(
                            "type",
                            "message",
                            "content",
                            List.of(Map.of("type", "output_text", "text", "{\"ok\":true}"))
                        )
                    )
                )
            )
        )
            .when(ai)
            .request(anyMap(), eq(35));
        assertTrue(
            ai
                .structured(
                    "test_schema",
                    "Only test data",
                    List.of(Map.of("role", "user", "content", "public")),
                    Map.of("type", "object")
                )
                .path("ok")
                .asBoolean()
        );
        verify(ai).request(
            argThat(body ->
                Boolean.TRUE.equals(((Map<?, ?>) ((Map<?, ?>) body.get("text")).get("format")).get("strict"))
            ),
            eq(35)
        );
        verify(ai).request(
            argThat(
                body ->
                    "gpt-6.1-sol".equals(body.get("model")) && Map.of("effort", "xhigh").equals(body.get("reasoning"))
            ),
            eq(35)
        );
    }

    @Test
    void unconfiguredClientNeverAttemptsSearch() {
        OpenAiClient ai = new OpenAiClient(mapper, "", "gpt-6.1-sol", "xhigh");
        assertThrows(OpenAiClient.Unavailable.class, () -> ai.webSearch("test", "public"));
    }

    @Test
    void conversationUsesConfiguredReasoningWithOnlyProvidedFunctionTools() {
        OpenAiClient ai = spy(new OpenAiClient(mapper, "test-only-never-sent", "gpt-6.1-sol", "xhigh"));
        doReturn(mapper.valueToTree(Map.of("status", "completed")))
            .when(ai)
            .request(anyMap(), eq(20));
        var tools = List.<Map<String, Object>>of(Map.of("type", "function", "name", "get_recent_visits"));
        ai.conversation(
            "test",
            List.of(Map.of("role", "user", "content", "test")),
            tools,
            Map.of("type", "object"),
            false,
            20
        );
        verify(ai).request(
            argThat(
                body ->
                    Boolean.FALSE.equals(body.get("store")) &&
                    "none".equals(body.get("tool_choice")) &&
                    tools.equals(body.get("tools")) &&
                    List.of("reasoning.encrypted_content").equals(body.get("include")) &&
                    Map.of("effort", "xhigh").equals(body.get("reasoning")) &&
                    "gpt-6.1-sol".equals(body.get("model")) &&
                    !body.toString().contains("test-only-never-sent")
            ),
            eq(20)
        );
    }

    @Test
    void configuredEffortOverrideAppliesAcrossAllRequestMethods() {
        OpenAiClient ai = spy(new OpenAiClient(mapper, "test-only-never-sent", "gpt-6.1-sol", "medium"));
        doReturn(
            mapper.valueToTree(
                Map.of(
                    "status",
                    "completed",
                    "output",
                    List.of(Map.of("type", "message", "content", List.of(Map.of("type", "output_text", "text", "{}"))))
                )
            )
        )
            .when(ai)
            .request(anyMap(), anyInt());
        ai.conversation("test", List.of(), List.of(), Map.of("type", "object"), false, 20);
        ai.structured("test_schema", "test", List.of(), Map.of("type", "object"));
        ai.webSearch("test", "public");
        verify(ai, times(3)).request(
            argThat(body -> Map.of("effort", "medium").equals(body.get("reasoning"))),
            anyInt()
        );
    }
}
