package cn.yuanqee.arena.hq.controller;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class SpaForwardController {

    @GetMapping({"", "/", "/pay", "/pay/{paymentId}"})
    public String forwardRoot() {
        return "forward:/index.html";
    }
}
