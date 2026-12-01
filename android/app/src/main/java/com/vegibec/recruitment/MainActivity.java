package com.vegibec.recruitment;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RecruitmentSessionPlugin.class);
        registerPlugin(NearbySyncPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void load() {
        bridgeBuilder.addWebViewListener(new WebViewListener() {
            private boolean checked;

            @Override
            public void onPageLoaded(WebView view) {
                if (checked) return;
                checked = true;

                // Older APKs registered the browser PWA worker over the bundled Android assets.
                view.evaluateJavascript("""
                    (async () => {
                        if (location.origin !== 'https://localhost' || !navigator.serviceWorker) return;
                        const registration = await navigator.serviceWorker.getRegistration('/');
                        if (registration?.scope !== location.origin + '/') return;
                        if (await registration.unregister()) location.reload();
                    })().catch(console.error);
                    """, null);
            }
        });
        super.load();
    }
}
