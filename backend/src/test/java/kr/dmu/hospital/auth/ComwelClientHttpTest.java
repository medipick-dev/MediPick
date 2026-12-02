package kr.dmu.hospital.auth;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import kr.dmu.hospital.common.ApiException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class ComwelClientHttpTest {

    private static final String BUSINESS = "1108200472";
    private final ExecutorService workers = Executors.newFixedThreadPool(2);
    private HttpServer server;
    private ComwelClient client;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(workers);
        client = new ComwelClient("test%2Bkey", "http://127.0.0.1:" + server.getAddress().getPort() + "/insurance");
    }

    @AfterEach
    void stop() {
        server.stop(0);
        workers.shutdownNow();
    }

    @Test
    void bothInsuranceRequestsArriveBeforeEitherCompletesAndResultsKeepInsuranceOrder() {
        var bothArrived = new CountDownLatch(2);
        var secondReturned = new CountDownLatch(1);
        var calls = new CopyOnWriteArrayList<Map<String, String>>();
        server.createContext("/insurance", exchange -> {
            var query = query(exchange);
            calls.add(query);
            bothArrived.countDown();
            if (!await(bothArrived)) {
                respond(exchange, 503, "");
                return;
            }
            if ("2".equals(query.get("opaBoheomFg"))) {
                respond(exchange, 200, singleWorkplace("second"));
                secondReturned.countDown();
            } else if (await(secondReturned)) {
                respond(exchange, 200, singleWorkplace("first"));
            } else {
                respond(exchange, 503, "");
            }
        });
        server.start();

        var rows = client.lookup(BUSINESS);
        assertEquals(
            List.of("first", "second"),
            rows
                .stream()
                .map(row -> row.get("saeopjangNm"))
                .toList()
        );
        assertEquals(
            List.of("1", "2"),
            calls
                .stream()
                .map(call -> call.get("opaBoheomFg"))
                .sorted()
                .toList()
        );
        for (var call : calls) {
            assertEquals("test+key", call.get("serviceKey"));
            assertEquals(BUSINESS, call.get("v_saeopjaDrno"));
            assertEquals("1", call.get("pageNo"));
            assertEquals("100", call.get("numOfRows"));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = { "unavailable", "malformed", "overflow", "empty" })
    void aFailedInsuranceResponseDiscardsTheSuccessfulWorkplace(String problem) {
        var validResponseSent = new CountDownLatch(1);
        server.createContext("/insurance", exchange -> {
            if ("1".equals(query(exchange).get("opaBoheomFg"))) {
                respond(exchange, 200, singleWorkplace("first"));
                validResponseSent.countDown();
                return;
            }
            if (!await(validResponseSent)) {
                respond(exchange, 503, "");
                return;
            }
            switch (problem) {
                case "unavailable" -> respond(exchange, 503, "service unavailable");
                case "malformed" -> respond(exchange, 200, "<response>");
                case "overflow" -> respond(
                    exchange,
                    200,
                    "<response><resultCode>00</resultCode><totalCount>101</totalCount></response>"
                );
                case "empty" -> respond(exchange, 200, "");
            }
        });
        server.start();

        ApiException error = assertThrows(ApiException.class, () -> client.lookup(BUSINESS));
        assertEquals(503, error.getStatus());
        assertEquals("사업자 정보를 조회하지 못했어요. 잠시 후 다시 시도해 주세요.", error.getMessage());
    }

    private static boolean await(CountDownLatch latch) throws IOException {
        try {
            return latch.await(5, TimeUnit.SECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IOException(error);
        }
    }

    private static String singleWorkplace(String name) {
        return "<response><resultCode>00</resultCode><totalCount>1</totalCount><items><item><saeopjangNm>" +
            name +
            "</saeopjangNm></item></items></response>";
    }

    private static Map<String, String> query(HttpExchange exchange) {
        return Stream.of(exchange.getRequestURI().getRawQuery().split("&"))
            .map(pair -> pair.split("=", 2))
            .collect(Collectors.toMap(pair -> pair[0], pair -> URLDecoder.decode(pair[1], StandardCharsets.UTF_8)));
    }

    private static void respond(HttpExchange exchange, int status, String body) throws IOException {
        try (exchange) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/xml; charset=utf-8");
            exchange.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
            if (bytes.length > 0)
                exchange.getResponseBody().write(bytes);
        }
    }
}
