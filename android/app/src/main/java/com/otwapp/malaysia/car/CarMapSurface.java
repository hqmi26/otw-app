package com.otwapp.malaysia.car;

import android.annotation.SuppressLint;
import android.app.Presentation;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Looper;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.car.app.CarContext;
import androidx.car.app.SurfaceCallback;
import androidx.car.app.SurfaceContainer;
import androidx.lifecycle.DefaultLifecycleObserver;
import androidx.lifecycle.LifecycleOwner;
import androidx.webkit.WebViewAssetLoader;
import java.util.Locale;

/**
 * Draws OTW's map on the car's screen. Android Auto hands over a drawing surface;
 * a hidden WebView shows the app's own map page (src/carMap.ts) on it, the same
 * MapLibre map and GrabMaps style as the phone, and is moved by GPS.
 *
 * Stage 4 test: whether this web map is smooth enough on a car screen, or the car
 * needs MapLibre's native map instead. The page logs "[car-fps]" to read that.
 */
public class CarMapSurface implements SurfaceCallback, DefaultLifecycleObserver, LocationListener {

    private static final String TAG = "OtwCarMap";
    /** The page is served from the app itself, at the same address the app uses. */
    private static final String PAGE = "https://localhost/index.html?car";

    private final CarContext context;
    private VirtualDisplay display;
    private Presentation presentation;
    private WebView web;
    private float density = 1;
    private boolean dark;
    private boolean listening;

    CarMapSurface(@NonNull CarContext context) {
        this.context = context;
        this.dark = context.isDarkMode();
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    public void onSurfaceAvailable(@NonNull SurfaceContainer container) {
        if (container.getSurface() == null) return;
        release();
        density = container.getDpi() / 160f;
        DisplayManager displays = context.getSystemService(DisplayManager.class);
        display = displays.createVirtualDisplay(
            "otw-car-map",
            container.getWidth(),
            container.getHeight(),
            container.getDpi(),
            container.getSurface(),
            0
        );
        presentation = new Presentation(context, display.getDisplay());
        web = new WebView(presentation.getContext());
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        // Serve the app's own pages (assets/public) at https://localhost, like the app does.
        WebViewAssetLoader.AssetsPathHandler assets = new WebViewAssetLoader.AssetsPathHandler(context);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
            .setDomain("localhost")
            .addPathHandler("/", (path) -> {
                WebResourceResponse found = assets.handle("public/" + (path.isEmpty() ? "index.html" : path));
                // The map's worker is a JavaScript module, which browsers only run with the right type.
                if (found != null && path.endsWith(".mjs")) found.setMimeType("text/javascript");
                return found;
            })
            .build();
        web.setWebViewClient(
            new WebViewClient() {
                @Nullable
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    return loader.shouldInterceptRequest(request.getUrl());
                }
            }
        );
        web.setWebChromeClient(
            new WebChromeClient() {
                @Override
                public boolean onConsoleMessage(ConsoleMessage message) {
                    Log.i(TAG, message.message());
                    return true;
                }
            }
        );
        web.loadUrl(PAGE + (dark ? "&dark" : ""));
        presentation.setContentView(web);
        presentation.show();
        listen();
        Log.i(TAG, "map on a " + container.getWidth() + "x" + container.getHeight() + " car screen at " + container.getDpi() + " dpi");
    }

    @Override
    public void onVisibleAreaChanged(@NonNull Rect area) {
        run(
            String.format(
                Locale.US,
                "window.otwCar&&otwCar.visible(%.0f,%.0f,%.0f,%.0f)",
                area.left / density,
                area.top / density,
                area.right / density,
                area.bottom / density
            )
        );
    }

    @Override
    public void onSurfaceDestroyed(@NonNull SurfaceContainer container) {
        release();
    }

    @Override
    public void onDestroy(@NonNull LifecycleOwner owner) {
        release();
    }

    void setDark(boolean next) {
        dark = next;
        run("window.otwCar&&otwCar.theme(" + next + ")");
    }

    @Override
    public void onLocationChanged(@NonNull Location location) {
        String heading = location.hasBearing() ? String.format(Locale.US, "%.1f", location.getBearing()) : "null";
        run(
            String.format(
                Locale.US,
                "window.otwCar&&otwCar.move(%.6f,%.6f,%s)",
                location.getLongitude(),
                location.getLatitude(),
                heading
            )
        );
    }

    // Older Android versions need these three to exist.
    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onProviderEnabled(@NonNull String provider) {}

    @Override
    public void onProviderDisabled(@NonNull String provider) {}

    private void run(String script) {
        if (web != null) web.evaluateJavascript(script, null);
    }

    private void listen() {
        if (listening) return;
        LocationManager manager = context.getSystemService(LocationManager.class);
        try {
            manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, Looper.getMainLooper());
            listening = true;
        } catch (SecurityException | IllegalArgumentException e) {
            Log.w(TAG, "no GPS for the car map", e);
        }
    }

    private void release() {
        if (listening) context.getSystemService(LocationManager.class).removeUpdates(this);
        listening = false;
        if (presentation != null) presentation.dismiss();
        presentation = null;
        if (web != null) web.destroy();
        web = null;
        if (display != null) display.release();
        display = null;
    }
}
