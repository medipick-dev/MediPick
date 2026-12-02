package kr.dmu.hospital.common;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.EnableAspectJAutoProxy;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@ExtendWith(SpringExtension.class)
@ContextConfiguration(classes = ControllerLoggingAspectTest.TestConfig.class)
class ControllerLoggingAspectTest {

    @Configuration
    @EnableAspectJAutoProxy
    static class TestConfig {

        @Bean
        ControllerLoggingAspect aspect() {
            return new ControllerLoggingAspect();
        }

        @Bean
        ExampleController controller() {
            return new ExampleController();
        }
    }

    @RestController
    static class ExampleController {

        static final ApiException CONFLICT = new ApiException(409, "이미 처리한 요청입니다.");

        @PostMapping("/api/example")
        public Map<String, String> echo(@RequestBody Map<String, String> value) {
            return value;
        }

        @GetMapping("/api/example/conflict")
        public void conflict() {
            throw CONFLICT;
        }

        @GetMapping("/api/example/unexpected")
        public void unexpected() {
            throw new IllegalStateException("private-db-host-and-password");
        }
    }

    @Autowired
    ExampleController controller;

    private final Logger logger = (Logger) LoggerFactory.getLogger(ControllerLoggingAspect.class);
    private ListAppender<ILoggingEvent> appender;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        mvc = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new ApiErrorHandler()).build();
        assertTrue(AopUtils.isAopProxy(controller));
    }

    @AfterEach
    void tearDown() {
        logger.detachAppender(appender);
        appender.stop();
    }

    @Test
    void proxiedSuccessReturnsTheOriginalObjectAndLogsNoPersonalInputOrResult() {
        Map<String, String> value = Map.of("email", "private-person@example.com", "password", "private-password");
        assertSame(value, controller.echo(value));
        String message = onlyMessage();
        assertTrue(message.matches("Controller ExampleController.echo outcome=success elapsedMs=\\d+"));
        assertFalse(message.contains("private"));
    }

    @Test
    void proxiedFailureRethrowsTheExactExceptionWithoutLoggingItsMessage() {
        assertSame(ExampleController.CONFLICT, assertThrows(ApiException.class, () -> controller.conflict()));
        assertTrue(onlyMessage().matches("Controller ExampleController.conflict outcome=error elapsedMs=\\d+"));
        assertFalse(onlyMessage().contains(ExampleController.CONFLICT.getMessage()));
    }

    @Test
    void controllerAdviceKeepsBusinessAndUnexpectedErrorContractsAfterAop() throws Exception {
        mvc.perform(get("/api/example/conflict"))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message").value("이미 처리한 요청입니다."));
        mvc.perform(get("/api/example/unexpected"))
            .andExpect(status().isInternalServerError())
            .andExpect(jsonPath("$.message").value("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."));
        assertEquals(2, appender.list.size());
        assertTrue(appender.list.stream().allMatch(event -> event.getFormattedMessage().contains("outcome=error")));
        assertTrue(appender.list.stream().allMatch(event -> event.getThrowableProxy() == null));
        assertTrue(appender.list.stream().noneMatch(event -> event.getFormattedMessage().contains("private-db")));
    }

    @Test
    void malformedJsonStillReturns400WithoutInvokingTheControllerAspect() throws Exception {
        mvc.perform(post("/api/example").contentType("application/json").content("{"))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("입력 형식을 확인해 주세요."));
        assertTrue(appender.list.isEmpty());
    }

    private String onlyMessage() {
        assertEquals(1, appender.list.size());
        assertNull(appender.list.get(0).getThrowableProxy());
        return appender.list.get(0).getFormattedMessage();
    }
}
