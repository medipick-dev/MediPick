package kr.dmu.hospital.auth;

import java.util.Map;
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletRequest;
import kr.dmu.hospital.common.ApiException;

@RestController
@RequestMapping("/api/auth/hospital")
public class HospitalAccountController {

    private final HospitalAccountService service;
    private final LoginAttemptLimiter loginLimits;

    public HospitalAccountController(HospitalAccountService service, LoginAttemptLimiter loginLimits) {
        this.service = service;
        this.loginLimits = loginLimits;
    }

    @PostMapping("/lookup")
    public Map<String, Object> lookup(@RequestBody Map<String, Object> body) {
        return service.lookup(body);
    }

    @PostMapping("/lookup/select")
    public Map<String, Object> select(@RequestBody Map<String, Object> body) {
        return service.select(body);
    }

    @PostMapping("/register")
    public Map<String, Object> register(@RequestBody Map<String, Object> body) {
        return service.register(body);
    }

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        LoginAttemptLimiter.Attempt attempt = loginLimits.begin("HOSPITAL", body, request);
        try {
            return service.login(body);
        } catch (ApiException error) {
            loginLimits.failed(attempt, error);
            throw error;
        }
    }

    @PostMapping("/login/hospitals")
    public Map<String, Object> loginHospitals(@RequestBody Map<String, Object> body) {
        return service.loginHospitals(body);
    }
}
