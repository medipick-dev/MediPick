package kr.dmu.hospital.integration;

import kr.dmu.hospital.auth.CurrentUser;
import org.bson.Document;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin/hospital-refreshes")
public class HospitalRefreshController {

    private final HospitalRefreshService refreshes;

    public HospitalRefreshController(HospitalRefreshService refreshes) {
        this.refreshes = refreshes;
    }

    @GetMapping
    public ResponseEntity<Document> list() {
        CurrentUser.requireAdmin();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(refreshes.list());
    }
}
