package com.alshami.inkreader;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/assets/web/index.html";
    private static final int REQ_FILES = 1, REQ_FOLDER = 2, REQ_SAVE = 3, REQ_TEXT = 4, REQ_PERM = 5;
    private static final String[] EXTS = {".pdf", ".epub", ".mobi", ".prc", ".azw", ".azw3", ".fb2", ".fbz", ".fb2.zip", ".cbz", ".txt"};

    private WebView web;
    private WebViewAssetLoader loader;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final ExecutorService net = Executors.newFixedThreadPool(2);
    private volatile String pending;
    private volatile boolean jsReady, reading, volKeys;
    private volatile String pendingSave;

    // ambient light sensor: smoothed lux sent to the reader every 2 seconds while reading
    private SensorManager sensors;
    private float lux = -1;
    private long luxSent;
    private boolean luxOn;
    private final SensorEventListener luxListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent e) {
            float v = e.values[0];
            lux = lux < 0 ? v : lux * 0.8f + v * 0.2f;
            long now = System.currentTimeMillis();
            if (now - luxSent > 2000) {
                luxSent = now;
                callJs("lux", String.valueOf(lux));
            }
        }

        @Override
        public void onAccuracyChanged(Sensor s, int a) {
        }
    };

    private void setLux(boolean on) {
        if (sensors == null) sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (sensors == null) return;
        Sensor s = sensors.getDefaultSensor(Sensor.TYPE_LIGHT);
        if (on && s != null && !luxOn) {
            lux = -1;
            luxSent = 0;
            luxOn = sensors.registerListener(luxListener, s, SensorManager.SENSOR_DELAY_NORMAL);
        } else if (!on && luxOn) {
            sensors.unregisterListener(luxListener);
            luxOn = false;
        }
    }

    private boolean luxWanted;
    private final StringBuilder navLog = new StringBuilder();

    private void logNav(String s) {
        synchronized (navLog) {
            if (navLog.length() < 600) navLog.append(s).append("; ");
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#e9e7e0"));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setSupportMultipleWindows(false);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING))
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(s, false);

        loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", this::serveAsset)
                .addPathHandler("/book/", this::serveBook)
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                // the reader is fully offline: anything outside the local origin is refused
                String sc = u.getScheme();
                if (!HOST.equals(u.getHost()) && !"blob".equals(sc) && !"data".equals(sc) && !"about".equals(sc)) {
                    logNav("blocked " + sc + ":" + u.getHost());
                    return status(403);
                }
                return loader.shouldInterceptRequest(u);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // book pages load in iframes from blob: URLs; cancelling them left every book on "opening"
                Uri u = r.getUrl();
                if (!r.isForMainFrame()) {
                    logNav("sub " + u.getScheme());
                    return false;
                }
                String sc = u.getScheme() == null ? "" : u.getScheme();
                if (HOST.equals(u.getHost()) || sc.equals("blob") || sc.equals("data") || sc.equals("about")) return false;
                openExternal(u.toString());
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        handleIntent(getIntent());
        web.loadUrl(START);
    }

    // app files with explicit MIME types (ES modules and workers need a JavaScript type)
    private WebResourceResponse serveAsset(String path) {
        if (path.contains("..")) return status(403);
        try {
            InputStream in = getAssets().open(path);
            String m = mime(path);
            return new WebResourceResponse(m, m.startsWith("text/") ? "utf-8" : null, in);
        } catch (IOException e) {
            return status(404);
        }
    }

    private static String mime(String p) {
        String e = p.substring(p.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        switch (e) {
            case "html": return "text/html";
            case "js": case "mjs": return "text/javascript";
            case "css": return "text/css";
            case "ttf": return "font/ttf";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "json": return "application/json";
            default: return "application/octet-stream";
        }
    }

    // ---------- book bytes for the reader: /book/<base64url(uri)> ----------
    private WebResourceResponse serveBook(String path) {
        try {
            String s = new String(Base64.decode(path, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP), StandardCharsets.UTF_8);
            Uri uri = Uri.parse(s);
            if ("file".equals(uri.getScheme())) {
                File f = new File(uri.getPath()).getCanonicalFile();
                boolean ok = f.getPath().startsWith(importDir().getCanonicalPath());
                if (!ok && hasAllFiles())
                    for (File r : storageRoots()) if (f.getPath().startsWith(r.getCanonicalPath() + "/")) ok = true;
                if (!ok) return status(403);
                if (!f.isFile()) return status(404);
                return ok(new FileInputStream(f), f.length());
            } else if (!"content".equals(uri.getScheme())) return status(403);
            InputStream in = getContentResolver().openInputStream(uri);
            if (in == null) return status(404);
            return ok(in, -1);
        } catch (Exception e) {
            return status(404);
        }
    }

    // explicit 200 with headers: some WebView versions stall a fetch() on a bare intercepted stream
    private static WebResourceResponse ok(InputStream in, long length) {
        java.util.Map<String, String> h = new java.util.HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("Access-Control-Allow-Origin", "https://" + HOST);
        if (length >= 0) h.put("Content-Length", String.valueOf(length));
        return new WebResourceResponse("application/octet-stream", null, 200, "OK", h, in);
    }

    private static WebResourceResponse status(int code) {
        return new WebResourceResponse("text/plain", "utf-8", code, code == 404 ? "Not Found" : "Forbidden",
                null, new ByteArrayInputStream(new byte[0]));
    }

    private File importDir() {
        File d = new File(getFilesDir(), "imported");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    // ---------- translation ----------
    private final java.util.HashMap<String, Translator> translators = new java.util.HashMap<>();

    private void trDone(String id, boolean ok, String text) { trDone(id, ok, text, "device"); }

    private void trDone(String id, boolean ok, String text, String engine) {
        callJs("onTranslated", JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(text == null ? "" : text) + "," + JSONObject.quote(engine));
    }

    private boolean online() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null) return false;
        Network n = cm.getActiveNetwork();
        NetworkCapabilities c = n == null ? null : cm.getNetworkCapabilities(n);
        return c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    // online: Google Translate's public web endpoint (more accurate, no key). Any failure falls back to the on-device model.
    private String translateOnline(String text, String from, String to) throws Exception {
        String sl = "auto".equals(from) ? "auto" : ("zh".equals(from) ? "zh-CN" : from), tl = "zh".equals(to) ? "zh-CN" : to;
        java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(
                "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" + sl + "&tl=" + tl).openConnection();
        c.setConnectTimeout(5000); c.setReadTimeout(9000); c.setDoOutput(true); c.setRequestMethod("POST");
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8");
        try (OutputStream o = c.getOutputStream()) { o.write(("q=" + java.net.URLEncoder.encode(text, "UTF-8")).getBytes(StandardCharsets.UTF_8)); }
        if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        try (InputStream in = c.getInputStream()) { byte[] buf = new byte[8192]; int r; while ((r = in.read(buf)) > 0) bo.write(buf, 0, r); }
        JSONArray parts = new JSONArray(new String(bo.toByteArray(), StandardCharsets.UTF_8)).getJSONArray(0);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < parts.length(); i++) { JSONArray p = parts.optJSONArray(i); if (p != null && !p.isNull(0)) sb.append(p.getString(0)); }
        if (sb.length() == 0) throw new IOException("empty");
        return sb.toString();
    }

    private void translateNow(String id, String text, String from, String to) {
        String src = TranslateLanguage.fromLanguageTag(from), dst = TranslateLanguage.fromLanguageTag(to);
        if (src == null || dst == null) { trDone(id, false, "هذه اللغة غير مدعومة في الترجمة"); return; }
        String key = src + ">" + dst;
        Translator tr = translators.get(key);
        if (tr == null) {
            tr = Translation.getClient(new TranslatorOptions.Builder().setSourceLanguage(src).setTargetLanguage(dst).build());
            translators.put(key, tr);
        }
        final Translator t = tr;
        t.downloadModelIfNeeded(new DownloadConditions.Builder().build())
                .addOnSuccessListener(v -> t.translate(text)
                        .addOnSuccessListener(r -> trDone(id, true, r))
                        .addOnFailureListener(e -> trDone(id, false, String.valueOf(e.getMessage()))))
                .addOnFailureListener(e -> trDone(id, false, "تعذر تنزيل حزمة اللغة، تأكد من الإنترنت لأول مرة: " + e.getMessage()));
    }

    // ---------- JS calls ----------
    private void callJs(String fn, String args) {
        runOnUiThread(() -> web.evaluateJavascript("window.app && app." + fn + "(" + args + ")", null));
    }

    private JSONObject describe(Uri uri) {
        JSONObject o = new JSONObject();
        String name = uri.getLastPathSegment();
        long size = 0;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                if (!c.isNull(0)) name = c.getString(0);
                if (!c.isNull(1)) size = c.getLong(1);
            }
        } catch (Exception ignored) {
        }
        try {
            o.put("uri", uri.toString());
            o.put("name", name == null ? "book" : name);
            o.put("size", size);
        } catch (Exception ignored) {
        }
        return o;
    }

    // ---------- whole-device scan ----------
    private boolean hasAllFiles() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private List<File> storageRoots() {
        List<File> roots = new ArrayList<>();
        File main = Environment.getExternalStorageDirectory();
        if (main != null && main.isDirectory()) roots.add(main);
        File[] dirs = getExternalFilesDirs(null);
        if (dirs != null) for (File d : dirs) {
            if (d == null) continue;
            String p = d.getAbsolutePath();
            int i = p.indexOf("/Android/data/");
            if (i <= 0) continue;
            File r = new File(p.substring(0, i));
            boolean dup = false;
            for (File x : roots) if (x.getAbsolutePath().equals(r.getAbsolutePath())) dup = true;
            if (!dup && r.isDirectory()) roots.add(r);
        }
        return roots;
    }

    private int scanDirs, scanFound;
    private long scanTick;

    private void scanDir(File dir, int depth, boolean isRoot, JSONArray out) {
        File[] list = dir.listFiles();
        if (list == null) return;
        scanDirs++;
        long now = System.currentTimeMillis();
        if (now - scanTick > 400) {
            scanTick = now;
            callJs("onScanProgress", scanDirs + "," + scanFound);
        }
        for (File f : list) {
            if (out.length() >= 20000) return;
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) {
                if (isRoot && name.equals("Android")) continue;
                if (depth < 12) scanDir(f, depth + 1, false, out);
            } else if (isBook(name) && f.length() > 0) {
                try {
                    JSONObject o = new JSONObject();
                    o.put("uri", Uri.fromFile(f).toString());
                    o.put("name", name);
                    o.put("size", f.length());
                    o.put("path", f.getAbsolutePath());
                    out.put(o);
                    scanFound++;
                } catch (Exception ignored) {
                }
            }
        }
    }

    private static boolean isBook(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        for (String e : EXTS) if (n.endsWith(e)) return true;
        return false;
    }

    private void walk(Uri tree, String docId, int depth, JSONArray out) throws Exception {
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
        String[] cols = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_SIZE};
        try (Cursor c = getContentResolver().query(children, cols, null, null, null)) {
            while (c != null && c.moveToNext() && out.length() < 5000) {
                String id = c.getString(0), name = c.getString(1), mime = c.getString(2);
                long size = c.isNull(3) ? 0 : c.getLong(3);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    if (depth < 8) walk(tree, id, depth + 1, out);
                } else if (name != null && isBook(name)) {
                    JSONObject o = new JSONObject();
                    o.put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, id).toString());
                    o.put("name", name);
                    o.put("size", size);
                    out.put(o);
                }
            }
        }
    }

    // a book opened from a file manager: keep access if possible, otherwise keep a private copy
    private void handleIntent(Intent i) {
        if (i == null || !Intent.ACTION_VIEW.equals(i.getAction()) || i.getData() == null) return;
        final Uri uri = i.getData();
        final int flags = i.getFlags();
        io.execute(() -> {
            JSONObject o = describe(uri);
            boolean kept = false;
            if ((flags & Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION) != 0) {
                try {
                    getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    kept = true;
                } catch (Exception ignored) {
                }
            }
            if (!kept) {
                try {
                    String name = o.optString("name", "book").replaceAll("[\\\\/:*?\"<>|]", "_");
                    File f = new File(importDir(), name);
                    if (!f.exists() || f.length() != o.optLong("size", -1)) {
                        try (InputStream in = getContentResolver().openInputStream(uri); OutputStream out = new FileOutputStream(f)) {
                            byte[] buf = new byte[65536];
                            int n;
                            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        }
                    }
                    o.put("uri", Uri.fromFile(f).toString());
                    o.put("size", f.length());
                } catch (Exception e) {
                    runOnUiThread(() -> Toast.makeText(this, "تعذر فتح الملف", Toast.LENGTH_LONG).show());
                    return;
                }
            }
            if (jsReady) callJs("openExternal", o.toString());
            else pending = o.toString();
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (luxWanted) setLux(true);
        if (jsReady) callJs("resume", "");
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        callJs("resume", "");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_SAVE) {
            final String text = pendingSave;
            pendingSave = null;
            if (res != RESULT_OK || data == null || data.getData() == null || text == null) return;
            final Uri u = data.getData();
            io.execute(() -> {
                boolean ok = false;
                try (OutputStream out = getContentResolver().openOutputStream(u)) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                    ok = true;
                } catch (Exception ignored) {
                }
                callJs("onSaved", String.valueOf(ok));
            });
            return;
        }
        if (res != RESULT_OK || data == null) return;
        if (req == REQ_TEXT && data.getData() != null) {
            final Uri u = data.getData();
            io.execute(() -> {
                try (InputStream in = getContentResolver().openInputStream(u)) {
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0 && bo.size() < 30_000_000) bo.write(buf, 0, n);
                    callJs("onTextPicked", JSONObject.quote(new String(bo.toByteArray(), StandardCharsets.UTF_8)));
                } catch (Exception e) {
                    callJs("onTextPicked", "''");
                }
            });
            return;
        }
        if (req == REQ_FILES) {
            final java.util.List<Uri> uris = new java.util.ArrayList<>();
            if (data.getClipData() != null) {
                ClipData cd = data.getClipData();
                for (int k = 0; k < cd.getItemCount(); k++) uris.add(cd.getItemAt(k).getUri());
            } else if (data.getData() != null) uris.add(data.getData());
            io.execute(() -> {
                JSONArray arr = new JSONArray();
                for (Uri u : uris) {
                    try {
                        getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (Exception ignored) {
                    }
                    arr.put(describe(u));
                }
                callJs("onPicked", arr.toString());
            });
        } else if (req == REQ_FOLDER && data.getData() != null) {
            Uri tree = data.getData();
            try {
                getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception ignored) {
            }
            callJs("onFolder", JSONObject.quote(tree.toString()));
        }
    }

    private void openExternal(String url) {
        Uri u = Uri.parse(url);
        String sc = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        if (!sc.equals("https") && !sc.equals("http") && !sc.equals("mailto") && !sc.equals("tel")) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "لا يوجد تطبيق لفتح الرابط", Toast.LENGTH_SHORT).show();
        }
    }

    private void applyReading(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            if (on) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            } else c.show(WindowInsets.Type.systemBars());
        } else {
            View d = getWindow().getDecorView();
            d.setSystemUiVisibility(on ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_STABLE : 0);
        }
    }

    private void applyBg(int color) {
        web.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
        boolean light = Color.luminance(color) > 0.5f;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance(light ? mask : 0, mask);
            }
        } else {
            View d = getWindow().getDecorView();
            int f = d.getSystemUiVisibility();
            f = light ? (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
            d.setSystemUiVisibility(f);
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (reading && volKeys && (k == KeyEvent.KEYCODE_VOLUME_DOWN || k == KeyEvent.KEYCODE_VOLUME_UP)) {
            if (e.getAction() == KeyEvent.ACTION_DOWN)
                callJs("key", k == KeyEvent.KEYCODE_VOLUME_DOWN ? "'next'" : "'prev'");
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.app ? app.back() : false", v -> {
            if (!"true".equals(v)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        callJs("pause", "");
        setLux(false);
    }

    @Override
    protected void onDestroy() {
        setLux(false);
        for (Translator t : translators.values()) t.close();
        io.shutdownNow();
        net.shutdownNow();
        web.destroy();
        super.onDestroy();
    }

    // ---------- bridge (called from the reader page) ----------
    private class Bridge {
        @JavascriptInterface
        public String ready() {
            jsReady = true;
            String p = pending;
            pending = null;
            return p == null ? "" : p;
        }

        @JavascriptInterface
        public void pickFiles() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(i, REQ_FILES);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "لا يوجد مدير ملفات", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void pickFolder() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), REQ_FOLDER);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "لا يوجد مدير ملفات", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void scanFolder(final String treeUri) {
            io.execute(() -> {
                try {
                    Uri tree = Uri.parse(treeUri);
                    JSONArray out = new JSONArray();
                    walk(tree, DocumentsContract.getTreeDocumentId(tree), 0, out);
                    callJs("onScan", JSONObject.quote(treeUri) + "," + out + ",null");
                } catch (Exception e) {
                    callJs("onScan", JSONObject.quote(treeUri) + ",[]," + JSONObject.quote("لا صلاحية للوصول، أضف المجلد من جديد"));
                }
            });
        }

        @JavascriptInterface
        public void setAutoLight(boolean on) {
            luxWanted = on;
            runOnUiThread(() -> setLux(on));
        }

        @JavascriptInterface
        public String navLog() {
            synchronized (navLog) {
                String s = navLog.toString();
                navLog.setLength(0);
                return s;
            }
        }

        @JavascriptInterface
        public boolean hasAllFiles() {
            return MainActivity.this.hasAllFiles();
        }

        @JavascriptInterface
        public void requestAllFiles() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 30) {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName())));
                    } catch (Exception e) {
                        try {
                            startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                        } catch (Exception ignored) {
                        }
                    }
                } else requestPermissions(new String[]{android.Manifest.permission.READ_EXTERNAL_STORAGE}, REQ_PERM);
            });
        }

        @JavascriptInterface
        public void scanDevice() {
            io.execute(() -> {
                JSONArray out = new JSONArray(), roots = new JSONArray();
                scanDirs = 0;
                scanFound = 0;
                if (hasAllFiles()) for (File r : storageRoots()) {
                    roots.put(r.getAbsolutePath());
                    scanDir(r, 0, true, out);
                }
                callJs("onDeviceScan", out + "," + roots);
            });
        }

        @JavascriptInterface
        public void saveText(String name, String mime, String text) {
            pendingSave = text;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "لا يوجد مدير ملفات", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void pickText() {
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(i, REQ_TEXT);
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, "لا يوجد مدير ملفات", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setBrightness(float v) {
            runOnUiThread(() -> {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = v < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : Math.max(0.01f, Math.min(1f, v));
                getWindow().setAttributes(lp);
            });
        }

        @JavascriptInterface
        public void lockRotation(boolean on) {
            runOnUiThread(() -> setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_LOCKED : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED));
        }

        @JavascriptInterface
        public void openUrl(String url) {
            runOnUiThread(() -> openExternal(url));
        }

        @JavascriptInterface
        public void copy(String text) {
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("text", text));
            });
        }

        @JavascriptInterface
        public void setReading(boolean on, boolean vol) {
            reading = on;
            volKeys = vol;
            runOnUiThread(() -> applyReading(on));
        }

        @JavascriptInterface
        public void setBg(String hex) {
            try {
                int c = Color.parseColor(hex);
                runOnUiThread(() -> applyBg(c));
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public int battery() {
            BatteryManager bm = (BatteryManager) getSystemService(BATTERY_SERVICE);
            return bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        }

        @JavascriptInterface
        public void translate(String id, String text, String from, String to, String engine) {
            if (!"device".equals(engine) && online()) {
                net.execute(() -> {
                    try { trDone(id, true, translateOnline(text, from, to), "net"); }
                    catch (Exception e) { runOnUiThread(() -> translateNow(id, text, from, to)); }
                });
            } else runOnUiThread(() -> translateNow(id, text, from, to));
        }

        @JavascriptInterface
        public void forget(String s) {
            Uri u = Uri.parse(s);
            try {
                if ("file".equals(u.getScheme())) {
                    File f = new File(u.getPath()).getCanonicalFile();
                    if (f.getPath().startsWith(importDir().getCanonicalPath())) f.delete();
                } else getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception ignored) {
            }
        }
    }
}
