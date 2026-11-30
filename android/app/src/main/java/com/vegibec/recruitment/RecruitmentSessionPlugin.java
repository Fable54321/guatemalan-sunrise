package com.vegibec.recruitment;

import android.webkit.CookieManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "RecruitmentSession")
public class RecruitmentSessionPlugin extends Plugin {
    @PluginMethod
    public void persistCookies(PluginCall call) {
        CookieManager.getInstance().flush();
        call.resolve();
    }
}
