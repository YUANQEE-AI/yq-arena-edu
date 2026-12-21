package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.dto.HqDtos.GrantPackRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.SavePackRequest;
import cn.yuanqee.arena.hq.security.AuthRequestContext;
import cn.yuanqee.arena.hq.service.TeacherAndPackService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "课程包发布与批量授权", description = "总部课程包清单维护与多校批量追加授权重签")
public class CoursePackController {

    private final TeacherAndPackService teacherAndPackService;

    public CoursePackController(TeacherAndPackService teacherAndPackService) {
        this.teacherAndPackService = teacherAndPackService;
    }

    @GetMapping("/packs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "查询总部课程包清单与已授权学校覆盖情况")
    public Map<String, Object> listPacks() {
        return teacherAndPackService.listPacks();
    }

    @PostMapping("/packs")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "发布或更新总部课程包")
    public Map<String, Object> createOrUpdatePack(
            HttpServletRequest req,
            @Valid @RequestBody SavePackRequest body
    ) {
        return teacherAndPackService.createOrUpdatePack(body, AuthRequestContext.currentClaims(req));
    }

    @PostMapping("/packs/{packId}/grant")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "向多所学校批量追加课程包授权并自动重签凭证")
    public Map<String, Object> grantPackToOrgs(
            HttpServletRequest req,
            @PathVariable String packId,
            @Valid @RequestBody GrantPackRequest body
    ) {
        return teacherAndPackService.grantPackToOrgs(packId, body, AuthRequestContext.currentClaims(req));
    }
}
