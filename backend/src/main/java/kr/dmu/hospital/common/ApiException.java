package kr.dmu.hospital.common;

public class ApiException extends RuntimeException {

    private final int status;
    private final int retryAfter;

    public ApiException(int status, String message) {
        this(status, message, 0);
    }

    public ApiException(int status, String message, int retryAfter) {
        super(message);
        this.status = status;
        this.retryAfter = retryAfter;
    }

    public int getStatus() {
        return status;
    }

    public int getRetryAfter() {
        return retryAfter;
    }
}
