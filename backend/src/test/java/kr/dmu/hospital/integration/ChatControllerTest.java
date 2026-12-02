package kr.dmu.hospital.integration;

import java.util.List;
import java.util.Map;
import kr.dmu.hospital.auth.UserPrincipal;
import kr.dmu.hospital.common.ApiException;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ChatControllerTest {

    private final ChatService service = mock(ChatService.class);
    private final ChatController controller = new ChatController(service);
    private final Map<String, Object> body = Map.of(
        "messages",
        List.of(Map.of("role", "user", "content", "병원을 찾아주세요")),
        "userId",
        "forged-member"
    );

    @AfterEach
    void clearContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void onlyAuthenticatedDatabasePrincipalIsPassedAndPrivateResponseIsNotCached() {
        UserPrincipal user = new UserPrincipal(member("member-123", "USER"));
        signIn(user);
        when(service.chat(body, user)).thenReturn(Map.of("previousVisits", List.of()));
        var response = controller.chat(body, request());
        assertEquals("no-store, private", response.getHeaders().getCacheControl());
        verify(service).chat(body, user);
        verifyNoMoreInteractions(service);
    }

    @Test
    void separateMembersAndAdminUseTheirOwnPrincipalRatherThanRequestIdentity() {
        UserPrincipal first = new UserPrincipal(member("member-123", "USER"));
        UserPrincipal second = new UserPrincipal(member("member-456", "ADMIN"));
        signIn(first);
        controller.chat(body, request());
        signIn(second);
        controller.chat(body, request());
        verify(service).chat(body, first);
        verify(service).chat(body, second);
        verifyNoMoreInteractions(service);
    }

    @Test
    void pendingIncompleteSocialAndHospitalAccountsAreRejectedBeforeService() {
        for (UserPrincipal user : List.of(
            UserPrincipal.forSignup(new Document("_id", "signup-123").append("authProvider", "GOOGLE")),
            new UserPrincipal(
                member("incomplete", "USER").append("authProvider", "KAKAO").append("profileComplete", false)
            ),
            new UserPrincipal(member("hospital", "HOSPITAL"))
        )) {
            signIn(user);
            assertEquals(403, assertThrows(ApiException.class, () -> controller.chat(body, request())).getStatus());
        }
        verifyNoInteractions(service);
    }

    @Test
    void anonymousAndMissingAuthenticationAre401() {
        assertEquals(401, assertThrows(ApiException.class, () -> controller.chat(body, request())).getStatus());
        SecurityContextHolder.getContext().setAuthentication(
            new AnonymousAuthenticationToken(
                "test",
                "anonymousUser",
                List.of(new SimpleGrantedAuthority("ROLE_ANONYMOUS"))
            )
        );
        assertEquals(401, assertThrows(ApiException.class, () -> controller.chat(body, request())).getStatus());
        verifyNoInteractions(service);
    }

    private Document member(String id, String role) {
        return new Document("_id", id)
            .append("loginId", id)
            .append("name", "동일 표시 이름")
            .append("role", role)
            .append("authProvider", "LOCAL");
    }

    private void signIn(UserPrincipal user) {
        SecurityContextHolder.getContext().setAuthentication(
            new UsernamePasswordAuthenticationToken(
                user,
                null,
                List.of(
                    new SimpleGrantedAuthority(
                        user.isProfileComplete() ? "ROLE_" + user.getRole() : "ROLE_PROFILE_PENDING"
                    )
                )
            )
        );
    }

    private MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("192.0.2.10");
        return request;
    }
}
