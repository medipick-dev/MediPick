package kr.dmu.hospital.integration;

import java.io.IOException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import kr.dmu.hospital.common.ApiException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Briefly pauses API requests while the verified collections are renamed. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 50)
public class HospitalStorageFilter extends OncePerRequestFilter {

    private final MongoTemplate mongo;

    public HospitalStorageFilter(MongoTemplate mongo) {
        this.mongo = mongo;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        try {
            HospitalStorage.collection(mongo);
        } catch (ApiException error) {
            response.setStatus(503);
            response.setHeader("Retry-After", "30");
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write("{\"message\":\"병원 정보를 정리하고 있어요. 잠시 후 다시 시도해 주세요.\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
