package kr.dmu.hospital.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import jakarta.servlet.http.HttpServletRequestWrapper;
import java.time.Instant;
import java.util.Map;
import kr.dmu.hospital.common.ApiErrorHandler;
import kr.dmu.hospital.common.ApiException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class LoginAttemptLimiterTest {

    @Test
    void forwardedHeadersAndWrappedRemoteAddressCannotOverrideThePeerByDefault() {
        MockHttpServletRequest request = request();
        request.addHeader("Forwarded", "for=203.0.113.1");
        request.addHeader("X-Forwarded-For", "203.0.113.2");
        request.addHeader("x-vercel-forwarded-for", "203.0.113.3");
        var wrapped = new HttpServletRequestWrapper(request) {
            @Override
            public String getRemoteAddr() {
                return "203.0.113.4";
            }
        };
        assertEquals("192.0.2.10", LoginAttemptLimiter.clientAddress(wrapped, false));
        assertEquals("203.0.113.3", LoginAttemptLimiter.clientAddress(wrapped, true));
    }

    @Test
    void trustedVercelHeaderRequiresExactlyOneLiteralAddress() {
        for (String invalid : new String[] {
            "localhost",
            "203.0.113.3, 203.0.113.4",
            "1.2.3.4:80",
            "256.1.1.1",
            " fe80::1",
            "fe80::1%eth0",
            "not-an-ip",
        }) {
            MockHttpServletRequest request = request();
            request.addHeader("x-vercel-forwarded-for", invalid);
            assertEquals("192.0.2.10", LoginAttemptLimiter.clientAddress(request, true), invalid);
        }
        MockHttpServletRequest duplicate = request();
        duplicate.addHeader("x-vercel-forwarded-for", "203.0.113.3");
        duplicate.addHeader("x-vercel-forwarded-for", "203.0.113.4");
        assertEquals("192.0.2.10", LoginAttemptLimiter.clientAddress(duplicate, true));
        MockHttpServletRequest ipv6 = request();
        ipv6.addHeader("x-vercel-forwarded-for", "2001:db8::1");
        assertEquals("2001:db8:0:0:0:0:0:1", LoginAttemptLimiter.clientAddress(ipv6, true));
    }

    @Test
    void bothLoginEndpointsStopBeforeAuthenticationAndReturnRetryAfter() throws Exception {
        AuthService auth = mock(AuthService.class);
        HospitalAccountService hospitals = mock(HospitalAccountService.class);
        LoginAttemptLimiter limits = mock(LoginAttemptLimiter.class);
        when(limits.begin(anyString(), anyMap(), any())).thenThrow(new ApiException(429, "로그인 시도가 많아요.", 123));
        var mvc = MockMvcBuilders.standaloneSetup(
            new AuthController(auth, limits),
            new HospitalAccountController(hospitals, limits)
        )
            .setControllerAdvice(new ApiErrorHandler())
            .build();
        for (String path : new String[] { "/api/auth/login", "/api/auth/hospital/login" }) {
            mvc.perform(
                post(path).contentType("application/json").content("{\"loginId\":\"member\",\"password\":\"wrong\"}")
            )
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "123"));
        }
        verifyNoInteractions(auth, hospitals);
    }

    @Test
    void authenticationFailuresAreRecordedButSuccessReturnsTheExistingPayload() {
        AuthService auth = mock(AuthService.class);
        LoginAttemptLimiter limits = mock(LoginAttemptLimiter.class);
        var attempt = new LoginAttemptLimiter.Attempt("account", "address", Instant.now());
        when(limits.begin(anyString(), anyMap(), any())).thenReturn(attempt);
        ApiException invalid = new ApiException(401, "아이디 또는 비밀번호가 맞지 않습니다.");
        Map<String, Object> body = Map.of("loginId", "member", "password", "wrong");
        when(auth.login(body)).thenThrow(invalid);
        AuthController controller = new AuthController(auth, limits);
        assertSame(invalid, assertThrows(ApiException.class, () -> controller.login(body, request())));
        verify(limits).failed(attempt, invalid);
        doReturn(Map.of("token", "signed-token")).when(auth).login(body);
        assertEquals("signed-token", controller.login(body, request()).get("token"));
        verify(limits, times(1)).failed(any(), any());
    }

    private MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("192.0.2.10");
        return request;
    }
}
