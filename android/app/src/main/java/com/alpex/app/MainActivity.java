package com.alpex.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

/** Alpex for Android: the same Alpex phone app (assets/www), fully offline. Data stays in this app on the phone. */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/assets/www/index.html";
    static final String FILES = "com.alpex.app.files";
    static final int PICK = 1;

    WebView web;
    ValueCallback<Uri[]> pending;   // the web page waiting for picked photos / files
    Uri shot;                       // where the camera app writes the new photo

    static class Out { File f; String mime; boolean failed; }
    final Map<Integer, Out> outs = new HashMap<>();
    int nextId = 1;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder().setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { /* no browser */ }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                return choose(cb, p);
            }
        });
        web.addJavascriptInterface(new Bridge(), "AlpexAndroid");
        web.loadUrl(START);
    }

    // ---------------------------------------------------------------- photos: camera or gallery / files
    boolean choose(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams p) {
        if (pending != null) pending.onReceiveValue(null);
        pending = cb;
        boolean image = false;
        for (String t : p.getAcceptTypes()) if (t != null && t.startsWith("image")) image = true;
        try {
            if (image && p.isCaptureEnabled()) {
                File dir = new File(getCacheDir(), "shots");
                dir.mkdirs();
                File f = new File(dir, "photo_" + System.currentTimeMillis() + ".jpg");
                shot = FileProvider.getUriForFile(this, FILES, f);
                Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                i.putExtra(MediaStore.EXTRA_OUTPUT, shot);
                i.setClipData(ClipData.newRawUri("", shot));
                i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(i, PICK);
            } else {
                shot = null;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(image ? "image/*" : "*/*");
                if (p.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                startActivityForResult(i, PICK);
            }
        } catch (Exception e) {
            pending.onReceiveValue(null);
            pending = null;
            Toast.makeText(this, "No camera / file app found", Toast.LENGTH_LONG).show();
        }
        return true;
    }

    @Override
    protected void onActivityResult(int req, int rc, Intent data) {
        super.onActivityResult(req, rc, data);
        if (req != PICK || pending == null) return;
        Uri[] res = null;
        if (rc == RESULT_OK) {
            if (shot != null) res = new Uri[]{shot};
            else if (data != null) {
                ClipData cd = data.getClipData();
                if (cd != null && cd.getItemCount() > 0) {
                    res = new Uri[cd.getItemCount()];
                    for (int i = 0; i < res.length; i++) res[i] = cd.getItemAt(i).getUri();
                } else if (data.getData() != null) res = new Uri[]{data.getData()};
            }
        }
        pending.onReceiveValue(res);
        pending = null;
    }

    // ---------------------------------------------------------------- PDF / Excel / backup from the page -> Downloads/Alpex + share
    class Bridge {
        @JavascriptInterface
        public int begin(String name, String mime) {
            File dir = new File(getCacheDir(), "out");
            dir.mkdirs();
            Out o = new Out();
            o.f = new File(dir, name.replaceAll("[^A-Za-z0-9._ -]", "_"));
            o.f.delete();
            o.mime = mime;
            synchronized (outs) { int id = nextId++; outs.put(id, o); return id; }
        }

        @JavascriptInterface
        public void chunk(int id, String b64) {
            Out o;
            synchronized (outs) { o = outs.get(id); }
            if (o == null || o.failed) return;
            try (FileOutputStream w = new FileOutputStream(o.f, true)) { w.write(Base64.decode(b64, Base64.DEFAULT)); }
            catch (Exception e) { o.failed = true; }
        }

        @JavascriptInterface
        public void end(int id) {
            final Out o;
            synchronized (outs) { o = outs.remove(id); }
            runOnUiThread(() -> deliver(o));
        }
    }

    void deliver(Out o) {
        if (o == null || o.failed) { Toast.makeText(this, "The file could not be saved", Toast.LENGTH_LONG).show(); return; }
        String msg = o.f.getName();
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, o.f.getName());
                cv.put(MediaStore.MediaColumns.MIME_TYPE, o.mime);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Alpex");
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                try (OutputStream w = getContentResolver().openOutputStream(u); InputStream r = new FileInputStream(o.f)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = r.read(buf)) > 0) w.write(buf, 0, n);
                }
                msg = "Saved in Downloads/Alpex: " + o.f.getName();
            } catch (Exception e) { /* still shared below */ }
        }
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
        Uri share = FileProvider.getUriForFile(this, FILES, o.f);
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType(o.mime);
        i.putExtra(Intent.EXTRA_STREAM, share);
        i.setClipData(ClipData.newRawUri("", share));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivity(Intent.createChooser(i, "Send " + o.f.getName())); } catch (Exception e) { /* saved only */ }
    }

    // ---------------------------------------------------------------- Back: close an open form first
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.alpexBack ? alpexBack() : false", v -> {
            if (!"true".equals(v)) super.onBackPressed();
        });
    }
}
