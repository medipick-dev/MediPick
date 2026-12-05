package kr.dmu.hospital.integration;

import java.util.List;
import kr.dmu.hospital.auth.AuthService;
import kr.dmu.hospital.auth.JwtAuthFilter;
import kr.dmu.hospital.auth.MongoAuthorizationRequests;
import kr.dmu.hospital.auth.SocialLoginFlow;
import kr.dmu.hospital.auth.SocialLoginSettings;
import kr.dmu.hospital.auth.SocialLoginTickets;
import kr.dmu.hospital.auth.SocialMemberService;
import kr.dmu.hospital.auth.SocialWithdrawalService;
import kr.dmu.hospital.auth.UserPrincipal;
import kr.dmu.hospital.common.ApiErrorHandler;
import kr.dmu.hospital.config.SecurityConfig;
import org.bson.Document;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit.jupiter.SpringExtension;
import org.springframework.test.context.web.WebAppConfiguration;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@ExtendWith(SpringExtension.class)
@WebAppConfiguration
@ContextConfiguration(classes = HospitalRefreshSecurityTest.TestConfig.class)
class HospitalRefreshSecurityTest {

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @Import({SecurityConfig.class, ApiErrorHandler.class})
    static class TestConfig {

        @Bean
        AuthService auth() {
            return mock(AuthService.class);
        }

        @Bean
        JwtAuthFilter jwt(AuthService auth) {
            return new JwtAuthFilter(auth);
        }

        @Bean
        SocialLoginSettings settings() {
            return new SocialLoginSettings("http://localhost:5174", "http://localhost:8080", "", "", "", "");
        }

        @Bean
        SocialLoginFlow flow(SocialLoginSettings settings) {
            return new SocialLoginFlow(settings, mock(SocialMemberService.class), mock(SocialLoginTickets.class),
                new MongoAuthorizationRequests(mock(MongoTemplate.class), settings), mock(SocialWithdrawalService.class));
        }

        @Bean
        HospitalRefreshService refreshes() {
            return mock(HospitalRefreshService.class);
        }

        @Bean
        HospitalRefreshController controller(HospitalRefreshService refreshes) {
            return new HospitalRefreshController(refreshes);
        }
    }

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private AuthService auth;
    @Autowired
    private HospitalRefreshService refreshes;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        reset(auth, refreshes);
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void anonymousCannotReadHistory() throws Exception {
        mvc.perform(get("/api/admin/hospital-refreshes")).andExpect(status().isUnauthorized());
        verifyNoInteractions(refreshes);
    }

    @ParameterizedTest
    @ValueSource(strings = {"USER", "HOSPITAL"})
    void nonAdminCannotReadHistory(String role) throws Exception {
        when(auth.authenticate("token")).thenReturn(new UserPrincipal(new Document("_id", "id").append("role", role)));
        mvc.perform(get("/api/admin/hospital-refreshes").header("Authorization", "Bearer token"))
            .andExpect(status().isForbidden());
        verifyNoInteractions(refreshes);
    }

    @Test
    void adminCanReadUncachedHistory() throws Exception {
        when(auth.authenticate("token")).thenReturn(new UserPrincipal(new Document("_id", "id").append("role", "ADMIN")));
        when(refreshes.list()).thenReturn(new Document("timezone", "Asia/Seoul").append("days", List.of()));
        mvc.perform(get("/api/admin/hospital-refreshes").header("Authorization", "Bearer token"))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$.timezone").value("Asia/Seoul"))
            .andExpect(jsonPath("$.days").isArray());
        verify(refreshes).list();
    }
}
