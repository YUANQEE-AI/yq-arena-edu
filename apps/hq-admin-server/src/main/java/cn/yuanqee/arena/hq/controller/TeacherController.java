package cn.yuanqee.arena.hq.controller;

import cn.yuanqee.arena.hq.dto.HqDtos.CreateTeacherRequest;
import cn.yuanqee.arena.hq.dto.HqDtos.UpdateTeacherRequest;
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
@Tag(name = "各校教师账号管理", description = "跨校教师名额治理与账号启停重置")
public class TeacherController {

    private final TeacherAndPackService teacherAndPackService;

    public TeacherController(TeacherAndPackService teacherAndPackService) {
        this.teacherAndPackService = teacherAndPackService;
    }

    @GetMapping("/teachers")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR','AUDITOR')")
    @Operation(summary = "分页查询各校教师账号列表与单位名额上限")
    public Map<String, Object> listTeachers(
            @RequestParam(required = false) String orgId,
            @RequestParam(required = false, defaultValue = "0") int page,
            @RequestParam(required = false, defaultValue = "200") int size
    ) {
        return teacherAndPackService.listTeachers(orgId, page, size);
    }

    @PostMapping("/teachers")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "为单位新建教师账号（受授权教师名额约束）")
    public Map<String, Object> createTeacher(
            HttpServletRequest req,
            @Valid @RequestBody CreateTeacherRequest body
    ) {
        return teacherAndPackService.createTeacher(body, AuthRequestContext.currentClaims(req));
    }

    @PatchMapping("/teachers/{uid}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER','OPS_OPERATOR')")
    @Operation(summary = "启停教师账号或重置密码")
    public Map<String, Object> updateTeacher(
            HttpServletRequest req,
            @PathVariable String uid,
            @Valid @RequestBody UpdateTeacherRequest body
    ) {
        return teacherAndPackService.updateTeacher(uid, body, AuthRequestContext.currentClaims(req));
    }

    @DeleteMapping("/teachers/{uid}")
    @PreAuthorize("hasAnyRole('SUPER_ADMIN','LICENSE_MANAGER')")
    @Operation(summary = "删除教师账号")
    public Map<String, Object> deleteTeacher(
            HttpServletRequest req,
            @PathVariable String uid
    ) {
        return teacherAndPackService.deleteTeacher(uid, AuthRequestContext.currentClaims(req));
    }
}
