package kr.dmu.hospital.common;

import java.util.concurrent.TimeUnit;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Measures controller method execution; HTTP response rendering remains Spring MVC's responsibility. */
@Aspect
@Component
public class ControllerLoggingAspect {

    private static final Logger log = LoggerFactory.getLogger(ControllerLoggingAspect.class);

    @Around(
        "within(kr.dmu.hospital..*) && (" +
            "@annotation(org.springframework.web.bind.annotation.RequestMapping) || " +
            "@annotation(org.springframework.web.bind.annotation.GetMapping) || " +
            "@annotation(org.springframework.web.bind.annotation.PostMapping) || " +
            "@annotation(org.springframework.web.bind.annotation.PutMapping) || " +
            "@annotation(org.springframework.web.bind.annotation.PatchMapping) || " +
            "@annotation(org.springframework.web.bind.annotation.DeleteMapping))"
    )
    public Object measure(ProceedingJoinPoint call) throws Throwable {
        long started = System.nanoTime();
        String handler = call.getSignature().getDeclaringType().getSimpleName() + "." + call.getSignature().getName();
        try {
            Object result = call.proceed();
            log.info("Controller {} outcome=success elapsedMs={}", handler, elapsed(started));
            return result;
        } catch (Throwable error) {
            // Never log request arguments, URLs, credentials, response bodies, or exception messages.
            log.warn("Controller {} outcome=error elapsedMs={}", handler, elapsed(started));
            throw error;
        }
    }

    private long elapsed(long started) {
        return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
    }
}
