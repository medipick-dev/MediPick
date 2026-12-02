package kr.dmu.hospital.auth;

import kr.dmu.hospital.integration.HospitalStorage;
import kr.dmu.hospital.integration.HospitalStorageFilter;
import kr.dmu.hospital.common.ControllerLoggingAspect;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.aop.support.AopUtils;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.autoconfigure.mongo.MongoAutoConfiguration;
import org.springframework.boot.autoconfigure.data.mongo.MongoDataAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Exercises the actual servlet-container order with an in-memory mock, never a Mongo server. */
@SpringBootTest(
    classes = CorsFilterOrderTest.TestApplication.class,
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = { "server.address=127.0.0.1", "server.port=0" }
)
class CorsFilterOrderTest {

    @Configuration
    @EnableAutoConfiguration(exclude = { MongoAutoConfiguration.class, MongoDataAutoConfiguration.class })
    @Import({ SocialLoginSecurityTest.TestConfig.class, HospitalStorageFilter.class, ControllerLoggingAspect.class })
    static class TestApplication {

        @Bean
        MongoTemplate mongo() {
            return mock(MongoTemplate.class);
        }
    }

    private static final String ALLOWED_ORIGIN = "http://127.0.0.1:5174";

    @Autowired
    TestRestTemplate client;

    @Autowired
    MongoTemplate mongo;

    @Autowired
    AuthController controller;

    @BeforeEach
    void setUp() {
        reset(mongo);
        assertTrue(AopUtils.isAopProxy(controller));
    }

    @Test
    void allowedPreflightCompletesBeforeStorageAndAuthenticationEvenDuringMaintenance() {
        maintenance();
        HttpHeaders headers = origin(ALLOWED_ORIGIN);
        headers.setAccessControlRequestMethod(HttpMethod.POST);
        headers.setAccessControlRequestHeaders(java.util.List.of("Authorization", "Content-Type", "Idempotency-Key"));
        var response = client.exchange(
            "/api/reservations",
            HttpMethod.OPTIONS,
            new HttpEntity<>(headers),
            String.class
        );
        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(ALLOWED_ORIGIN, response.getHeaders().getAccessControlAllowOrigin());
        assertTrue(response.getHeaders().getAccessControlAllowMethods().contains(HttpMethod.POST));
        assertNull(response.getHeaders().getFirst(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS));
        verifyNoInteractions(mongo);
    }

    @Test
    void rejectedOriginsAndHeadersNeverReachStorage() {
        HttpHeaders headers = origin("https://untrusted.example");
        var response = client.exchange("/api/health", HttpMethod.GET, new HttpEntity<>(headers), String.class);
        assertEquals(HttpStatus.FORBIDDEN, response.getStatusCode());
        assertNull(response.getHeaders().getAccessControlAllowOrigin());

        headers = origin(ALLOWED_ORIGIN);
        headers.setAccessControlRequestMethod(HttpMethod.POST);
        headers.setAccessControlRequestHeaders(java.util.List.of("X-Unapproved-Header"));
        response = client.exchange("/api/reservations", HttpMethod.OPTIONS, new HttpEntity<>(headers), String.class);
        assertEquals(HttpStatus.FORBIDDEN, response.getStatusCode());
        verifyNoInteractions(mongo);
    }

    @Test
    void maintenanceResponseRetainsCorsAndOriginalStatusBodyAndRetryHeader() {
        maintenance();
        var response = client.exchange(
            "/api/auth/register",
            HttpMethod.POST,
            new HttpEntity<>(origin(ALLOWED_ORIGIN)),
            String.class
        );
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, response.getStatusCode());
        assertEquals(ALLOWED_ORIGIN, response.getHeaders().getAccessControlAllowOrigin());
        assertEquals("30", response.getHeaders().getFirst(HttpHeaders.RETRY_AFTER));
        assertEquals("{\"message\":\"병원 정보를 정리하고 있어요. 잠시 후 다시 시도해 주세요.\"}", response.getBody());
        verify(mongo).findById(HospitalStorage.STATE_ID, Document.class, HospitalStorage.STATE_COLLECTION);
    }

    @Test
    void unauthenticatedResponseStillUsesSecurityJsonAndCors() {
        var response = client.exchange(
            "/api/reservations",
            HttpMethod.GET,
            new HttpEntity<>(origin(ALLOWED_ORIGIN)),
            String.class
        );
        assertEquals(HttpStatus.UNAUTHORIZED, response.getStatusCode());
        assertEquals(ALLOWED_ORIGIN, response.getHeaders().getAccessControlAllowOrigin());
        assertEquals("{\"message\":\"로그인이 필요합니다.\"}", response.getBody());
    }

    private HttpHeaders origin(String value) {
        HttpHeaders headers = new HttpHeaders();
        headers.setOrigin(value);
        return headers;
    }

    private void maintenance() {
        when(mongo.findById(HospitalStorage.STATE_ID, Document.class, HospitalStorage.STATE_COLLECTION)).thenReturn(
            new Document("phase", "MIGRATING")
        );
    }
}
