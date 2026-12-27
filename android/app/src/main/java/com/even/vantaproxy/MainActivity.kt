package com.even.vantaproxy

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.TrafficStats
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Process
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.border
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

// VantaProxy UI — blue-black + blue-white, minimal professional
const val APP_VERSION = "27.0.1-alpha"
// Public free node pool (quality not guaranteed); no private links baked in.
const val POOL_FILTER_URL =
    "https://cheneva283-ops.github.io/pool-filter/nodes.txt"
private const val AUTO_UPDATE_INTERVAL_MS = 6L * 60 * 60 * 1000
// Deep blue-black brand palette with ice-blue accents (not pure black).
private val Bg = Color(0xFF060D1A)
private val Panel = Color(0xFF101B30)
private val Panel2 = Color(0xFF16263F)
private val Panel3 = Color(0xFF1D3153)
private val AccentBlue = Color(0xFF2E8CFF)
private val AccentBlue2 = Color(0xFF6FC3FF)
private val AccentBlue3 = Color(0xFFB9E2FF)
private val Accent = AccentBlue
private val Accent2 = Color(0xFF3DDC84)
private val Ink = Color(0xFFF2F7FF)
private val Muted = Color(0xFF8FA6C4)

/**
 * Launch parameters, including the CI hooks:
 * `am start -n com.even.vantaproxy/.MainActivity --es sub_url <url>
 *  --ez auto_connect true`
 * A sub_url passed this way is imported in memory only: it is never
 * persisted and never logged.
 */
data class LaunchParams(
    val subUrl: String?,
    val autoConnect: Boolean,
    val nonce: Int,
    // CI real-screenshot hooks (emulator): force UI language / About.
    val uiLang: String? = null,
    val openAbout: Boolean = false,
)

class MainActivity : ComponentActivity() {

    private var pendingConfig: String? = null
    private var launchParams by mutableStateOf(LaunchParams(null, false, 0))

    private val vpnPermission = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            // In the auto-connect flow the permission dialog is shown
            // while the subscription is still downloading, so there may
            // be no config yet; onConnect will start the service once
            // the import finishes (prepare() returns null by then).
            if (pendingConfig != null) startVpn()
        } else {
            pendingConfig = null
            VantaVpnService.reportError(
                                I18n.t(AppSettings.language(this), "vpnDenied")
                            )
        }
    }

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Denied is fine: the foreground service still runs, its
           notification is simply hidden by the system. */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        launchParams = paramsFrom(intent, nonce = 1)
        // In CI auto-connect runs, skip the notification permission
        // dialog so it cannot cover / race the VPN permission dialog.
        if (!launchParams.autoConnect) requestNotificationPermission()
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = Accent, onPrimary = Color.White,
                    background = Bg, onBackground = Ink,
                    surface = Panel, onSurface = Ink,
                    surfaceVariant = Panel2, onSurfaceVariant = Muted,
                )
            ) {
                VantaProxyApp(
                    launchParams = launchParams,
                    onPrepareVpn = { prepareVpn() },
                    onConnect = { nodes, mode, selected ->
                        val config = runCatching {
                            SingBoxConfig.build(nodes, mode, selected)
                        }.getOrElse { e ->
                            VantaVpnService.reportError(
                                I18n.t(
                                    AppSettings.language(this), "configFail",
                                    "error" to (e.message ?: e.javaClass.simpleName),
                                )
                            )
                            return@VantaProxyApp
                        }
                        pendingConfig = config
                        VantaVpnService.reportConnecting()
                        val prepareIntent = VpnService.prepare(this)
                        if (prepareIntent != null) {
                            vpnPermission.launch(prepareIntent)
                        } else {
                            startVpn()
                        }
                    },
                    onDisconnect = {
                        pendingConfig = null
                        startService(
                            Intent(this, VantaVpnService::class.java)
                                .setAction(VantaVpnService.ACTION_STOP)
                        )
                    },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        launchParams = paramsFrom(intent, nonce = launchParams.nonce + 1)
    }

    private fun paramsFrom(intent: Intent?, nonce: Int): LaunchParams =
        LaunchParams(
            subUrl = intent?.getStringExtra(EXTRA_SUB_URL)
                ?.takeIf { it.isNotBlank() },
            autoConnect = intent?.getBooleanExtra(EXTRA_AUTO_CONNECT, false)
                ?: false,
            nonce = nonce,
            uiLang = intent?.getStringExtra(EXTRA_UI_LANG)
                ?.takeIf { it in setOf("zh", "en", "ja", "ko", "ru") },
            openAbout = intent?.getBooleanExtra(EXTRA_OPEN_ABOUT, false)
                ?: false,
        )

    private fun prepareVpn() {
        val prepareIntent = VpnService.prepare(this)
        if (prepareIntent != null) vpnPermission.launch(prepareIntent)
    }

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun startVpn() {
        val config = pendingConfig ?: return
        startForegroundService(
            Intent(this, VantaVpnService::class.java)
                .putExtra(VantaVpnService.EXTRA_CONFIG, config)
        )
    }

    companion object {
        const val EXTRA_SUB_URL = "sub_url"
        const val EXTRA_AUTO_CONNECT = "auto_connect"
        const val EXTRA_UI_LANG = "ui_lang"
        const val EXTRA_OPEN_ABOUT = "open_about"
    }
}

private fun demoNodes(lang: String): List<Node> = listOf(
    Node(I18n.t(lang, "demoTokyo"), "vmess", "example.com", 443, latencyMs = 38),
    Node(I18n.t(lang, "demoSingapore"), "vless", "example.com", 443, latencyMs = 72),
    Node(I18n.t(lang, "demoLA"), "hysteria2", "example.com", 443, latencyMs = 141),
)

/** Localise MPERR-coded fetch errors; other messages pass through. */
fun localizeError(lang: String, e: Exception): String {
    val msg = e.message ?: return e.javaClass.simpleName
    if (!msg.startsWith("MPERR:")) return msg
    val parts = msg.removePrefix("MPERR:").split(":")
    val code = parts.getOrNull(1)
    return if (code != null) {
        I18n.t(lang, parts[0], "code" to code)
    } else {
        I18n.t(lang, parts[0])
    }
}

/** Status message kept as key+arg so it re-renders on language switch. */
data class UiMsg(val key: String, val arg: String = "") {
    fun render(lang: String): String =
        if (arg.isEmpty()) I18n.t(lang, key)
        else I18n.t(lang, key, "count" to arg, "code" to arg, "error" to arg)
}

/**
 * Connectivity probe through the tunnel (the app's own traffic is not
 * excluded from the VPN). Returns the HTTP status code; throws on
 * transport errors. Call off the main thread.
 */
private fun probeGenerate204(): Int {
    val connection = (URL("https://www.gstatic.com/generate_204")
        .openConnection() as HttpURLConnection).apply {
        connectTimeout = 10_000
        readTimeout = 10_000
        instanceFollowRedirects = false
        setRequestProperty("User-Agent", "VantaProxy/0.1")
    }
    try {
        return connection.responseCode
    } finally {
        connection.disconnect()
    }
}

@Composable
fun VantaProxyApp(
    launchParams: LaunchParams,
    onPrepareVpn: () -> Unit,
    onConnect: (List<Node>, String, String?) -> Unit,
    onDisconnect: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val vpnState by VantaVpnService.state.collectAsState()
    val connected = vpnState.status == VantaVpnService.VpnStatus.Connected
    val connecting = vpnState.status == VantaVpnService.VpnStatus.Connecting

    val saved = remember { NodeStore.load(context) }
    val appSettings = remember { AppSettings.load(context) }
    var lang by remember {
        mutableStateOf(launchParams.uiLang ?: appSettings.language)
    }
    var autoUpdate by remember { mutableStateOf(appSettings.autoUpdate) }
    var lastSubUpdate by remember { mutableStateOf(appSettings.lastSubUpdate) }
    var showAbout by remember { mutableStateOf(launchParams.openAbout) }
    fun tr(key: String, vararg vars: Pair<String, Any>): String =
        I18n.t(lang, key, *vars)
    var nodes by remember {
        mutableStateOf(saved.nodes.ifEmpty { demoNodes(appSettings.language) })
    }
    var selected by remember {
        mutableStateOf(
            saved.selectedName?.takeIf { name -> nodes.any { it.name == name } }
                ?: nodes.firstOrNull()?.name
        )
    }
    var mode by remember { mutableStateOf("rule") }
    var showImport by remember { mutableStateOf(false) }
    var importing by remember { mutableStateOf(false) }
    var importMessage by remember { mutableStateOf<UiMsg?>(null) }
    var testMessage by remember { mutableStateOf<UiMsg?>(null) }
    var testing by remember { mutableStateOf(false) }
    // Only user-imported / previously saved nodes are persisted. Demo
    // nodes and CI-injected subscriptions never touch disk.
    var persistEnabled by remember { mutableStateOf(saved.nodes.isNotEmpty()) }
    var savedSubUrl by remember { mutableStateOf(saved.subscriptionUrl) }
    var tab by remember { mutableStateOf("home") }
    var traffic by remember { mutableStateOf(TrafficUi()) }

    // Live traffic from this app's UID counters (the libbox core runs
    // in-process, so tunnel traffic is attributed to our UID).
    // Baseline is taken when the connection comes up; rates are the
    // per-second delta, totals are this session's cumulative bytes.
    LaunchedEffect(connected) {
        if (!connected) {
            traffic = TrafficUi()
            return@LaunchedEffect
        }
        val uid = Process.myUid()
        var baseTx = TrafficStats.getUidTxBytes(uid)
        var baseRx = TrafficStats.getUidRxBytes(uid)
        if (baseTx < 0 || baseRx < 0) return@LaunchedEffect
        var lastTx = baseTx
        var lastRx = baseRx
        var lastAt = System.currentTimeMillis()
        while (true) {
            delay(1_000)
            val tx = TrafficStats.getUidTxBytes(uid)
            val rx = TrafficStats.getUidRxBytes(uid)
            val now = System.currentTimeMillis()
            if (tx < 0 || rx < 0) break
            // Counter reset (e.g. reboot): re-baseline instead of
            // reporting negative totals.
            if (tx < baseTx) baseTx = tx
            if (rx < baseRx) baseRx = rx
            val secs = ((now - lastAt) / 1000.0).coerceAtLeast(0.001)
            traffic = TrafficUi(
                upRate = ((tx - lastTx).coerceAtLeast(0)) / secs,
                downRate = ((rx - lastRx).coerceAtLeast(0)) / secs,
                upTotal = tx - baseTx,
                downTotal = rx - baseRx,
            )
            lastTx = tx
            lastRx = rx
            lastAt = now
        }
    }

    fun persist(currentNodes: List<Node>, currentSelected: String?) {
        if (!persistEnabled) return
        NodeStore.save(context, currentNodes, currentSelected, savedSubUrl)
    }

    fun runConnectivityTest() {
        if (testing) return
        testing = true
        testMessage = UiMsg("testing")
        scope.launch {
            var lastError = ""
            var code: Int? = null
            // The tunnel may need a moment after the core reports
            // Connected; retry a few times before declaring failure.
            for (attempt in 1..3) {
                try {
                    code = withContext(Dispatchers.IO) { probeGenerate204() }
                    break
                } catch (e: Exception) {
                    lastError = e.message ?: e.javaClass.simpleName
                    if (attempt < 3) delay(1_500)
                }
            }
            if (VantaVpnService.state.value.status ==
                VantaVpnService.VpnStatus.Connected
            ) {
                testMessage = when {
                    code == 204 -> UiMsg("testOk")
                    code != null -> UiMsg("testFailHttp", code.toString())
                    else -> UiMsg("testFail", lastError)
                }
            }
            testing = false
        }
    }

    // Auto-run the connectivity test once per successful connection so
    // the result is on screen without any tapping (CI screenshot).
    LaunchedEffect(connected) {
        if (connected) {
            delay(800)
            runConnectivityTest()
        } else {
            testMessage = null
        }
    }

    // Subscription auto-update: on launch, if enabled and the saved
    // subscription is older than 6h, refresh it. Failure keeps the
    // existing nodes and only updates the status line.
    LaunchedEffect(Unit) {
        val url = savedSubUrl
        if (!autoUpdate || url.isNullOrBlank() || !persistEnabled ||
            launchParams.subUrl != null ||
            System.currentTimeMillis() - lastSubUpdate <
            AUTO_UPDATE_INTERVAL_MS
        ) {
            return@LaunchedEffect
        }
        importing = true
        try {
            val fetched = withContext(Dispatchers.IO) {
                SubscriptionFetcher.fetch(url)
            }
            val keepSelected = selected
            nodes = fetched
            selected = fetched.firstOrNull { it.name == keepSelected }?.name
                ?: fetched.first().name
            lastSubUpdate = System.currentTimeMillis()
            AppSettings.saveLastSubUpdate(context, lastSubUpdate)
            NodeStore.save(context, fetched, selected, url)
            importMessage = UiMsg("autoUpdated", fetched.size.toString())
        } catch (e: Exception) {
            importMessage = UiMsg("autoUpdateFail", localizeError(lang, e))
        } finally {
            importing = false
        }
    }

    // CI hook: import sub_url (memory only) and optionally auto-connect.
    LaunchedEffect(launchParams.nonce) {
        val subUrl = launchParams.subUrl
        if (subUrl == null && !launchParams.autoConnect) return@LaunchedEffect
        // Show the VPN permission dialog immediately, in parallel with
        // the subscription download, so it is not delayed by the fetch.
        if (launchParams.autoConnect) onPrepareVpn()
        var imported: List<Node>? = null
        if (subUrl != null) {
            importing = true
            importMessage = UiMsg("connectingSub")
            imported = try {
                withContext(Dispatchers.IO) { SubscriptionFetcher.fetch(subUrl) }
            } catch (e: Exception) {
                importMessage = UiMsg("subImportFail", localizeError(lang, e))
                null
            }
            importing = false
            if (imported != null) {
                nodes = imported
                selected = imported.first().name
                // CI-injected subscription: do not persist anything.
                persistEnabled = false
                importMessage = UiMsg("importedCount", imported.size.toString())
            }
        }
        if (launchParams.autoConnect) {
            // If a subscription was injected but failed to import, do
            // not fall back to demo/saved nodes: surface the failure.
            val toConnect = imported ?: if (subUrl == null) nodes else emptyList()
            if (toConnect.isNotEmpty()) {
                onConnect(toConnect, mode, toConnect.first().name)
            }
        }
    }

    val profileName = when {
        savedSubUrl == POOL_FILTER_URL -> tr("configNamePool")
        !savedSubUrl.isNullOrBlank() ->
            runCatching { Uri.parse(savedSubUrl).host }.getOrNull()
                ?.takeIf { it.isNotBlank() } ?: "VantaProxy"
        else -> "VantaProxy"
    }

    Box(Modifier.fillMaxSize().background(Bg)) {
        Column(
            Modifier.fillMaxSize()
                .padding(start = 18.dp, end = 18.dp, top = 18.dp, bottom = 104.dp)
        ) {
            // Top bar: profile + start/stop pill.
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f)
                        .clip(RoundedCornerShape(18.dp))
                        .clickable { tab = "config" }
                        .padding(4.dp),
                ) {
                    Image(
                        painter = painterResource(R.drawable.logo),
                        contentDescription = "VantaProxy",
                        modifier = Modifier.size(48.dp)
                            .clip(RoundedCornerShape(15.dp))
                            .border(1.5.dp, AccentBlue3, RoundedCornerShape(15.dp)),
                        contentScale = ContentScale.Fit,
                    )
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f, fill = false)) {
                        Text(
                            profileName, color = Ink,
                            fontWeight = FontWeight.Bold, fontSize = 22.sp,
                            maxLines = 1,
                        )
                        Text(
                            when {
                                connected -> tr(
                                    "heroConnected", "name" to (selected ?: "")
                                )
                                connecting -> tr("connecting")
                                else -> tr("disconnected")
                            },
                            color = if (connected) AccentBlue3 else Muted,
                            fontSize = 13.sp, maxLines = 1,
                        )
                    }
                    Spacer(Modifier.width(4.dp))
                    LineIcon("chevDown", Muted, 20.dp)
                }
                Spacer(Modifier.width(10.dp))
                Button(
                    onClick = {
                        if (connected || connecting) {
                            onDisconnect()
                        } else {
                            onConnect(nodes, mode, selected)
                        }
                    },
                    enabled = nodes.isNotEmpty(),
                    shape = RoundedCornerShape(999.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (connected) Panel3 else AccentBlue,
                        contentColor = if (connected) AccentBlue3 else Color.White,
                    ),
                    modifier = Modifier.height(50.dp),
                ) {
                    Text(
                        when {
                            connected -> tr("stopBtn")
                            connecting -> tr("cancelConnect")
                            else -> tr("startBtn")
                        },
                        fontSize = 16.sp, fontWeight = FontWeight.Bold,
                    )
                }
            }

            if (vpnState.status == VantaVpnService.VpnStatus.Error &&
                vpnState.message.isNotBlank()
            ) {
                Spacer(Modifier.height(8.dp))
                Text(
                    tr("connectFail", "error" to vpnState.message),
                    color = Color(0xFFFF8A8A), fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            if (importMessage != null) {
                Spacer(Modifier.height(8.dp))
                Text(importMessage!!.render(lang), color = AccentBlue2, fontSize = 13.sp)
            }
            if (testMessage != null) {
                Spacer(Modifier.height(8.dp))
                Text(
                    testMessage!!.render(lang),
                    color = if (testMessage?.key == "testOk") Accent2 else AccentBlue2,
                    fontSize = 15.sp, fontWeight = FontWeight.Bold,
                )
            }

            Spacer(Modifier.height(18.dp))

            when (tab) {
                "nodes" -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.clip(RoundedCornerShape(999.dp))
                                .background(Panel)
                                .clickable { tab = "home" }
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                        ) {
                            LineIcon("back", AccentBlue3, 17.dp)
                            Spacer(Modifier.width(4.dp))
                            Text(tr("backBtn"), color = AccentBlue3, fontWeight = FontWeight.Bold)
                        }
                        Spacer(Modifier.width(12.dp))
                        Text(
                            tr("nodesTitle"), color = Ink,
                            fontWeight = FontWeight.Bold, fontSize = 20.sp,
                        )
                        Spacer(Modifier.weight(1f))
                        Text(
                            tr("nodeCount", "count" to nodes.size),
                            color = Muted, fontSize = 13.sp,
                        )
                    }
                    Spacer(Modifier.height(14.dp))
                    LazyColumn(
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        items(nodes) { node ->
                            Card(
                                colors = CardDefaults.cardColors(
                                    containerColor = if (node.name == selected) {
                                        Panel3
                                    } else {
                                        Panel
                                    }
                                ),
                                shape = RoundedCornerShape(24.dp),
                                modifier = Modifier.fillMaxWidth()
                                    .clickable {
                                        selected = node.name
                                        persist(nodes, node.name)
                                    },
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.padding(18.dp),
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(
                                            node.name, color = Ink,
                                            fontWeight = FontWeight.Bold,
                                            fontSize = 16.sp, maxLines = 1,
                                        )
                                        Text(
                                            "${node.server}:${node.port}",
                                            color = Muted, fontSize = 13.sp,
                                            maxLines = 1,
                                        )
                                    }
                                    Text(
                                        node.protocol.uppercase(), color = AccentBlue3,
                                        fontSize = 11.sp, fontWeight = FontWeight.Bold,
                                    )
                                    Spacer(Modifier.width(10.dp))
                                    Text(
                                        node.latencyMs?.let { "$it ms" }
                                            ?: tr("notTested"),
                                        color = if ((node.latencyMs ?: 999) < 150) {
                                            Accent2
                                        } else {
                                            Muted
                                        },
                                        fontSize = 13.sp,
                                    )
                                    if (node.name == selected) {
                                        Spacer(Modifier.width(8.dp))
                                        LineIcon("check", AccentBlue2, 20.dp)
                                    }
                                }
                            }
                        }
                    }
                    if (connected) {
                        Spacer(Modifier.height(12.dp))
                        OutlinedButton(
                            onClick = { runConnectivityTest() },
                            enabled = !testing,
                            modifier = Modifier.fillMaxWidth().height(48.dp),
                            shape = RoundedCornerShape(999.dp),
                        ) {
                            Text(if (testing) tr("testing") else tr("testConn"))
                        }
                    }
                }

                "config" -> {
                    Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = Panel),
                            shape = RoundedCornerShape(28.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(Modifier.padding(20.dp)) {
                                CardHead("layers", tr("currentConfig"))
                                Text(
                                    profileName, color = Ink,
                                    fontWeight = FontWeight.Bold, fontSize = 22.sp,
                                )
                                Text(
                                    when {
                                        savedSubUrl.isNullOrBlank() -> tr("subNone")
                                        lastSubUpdate > 0 -> tr(
                                            "lastUpdate",
                                            "time" to java.text.DateFormat
                                                .getDateTimeInstance()
                                                .format(java.util.Date(lastSubUpdate)),
                                        )
                                        else -> tr("nodeCount", "count" to nodes.size)
                                    },
                                    color = Muted, fontSize = 13.sp,
                                )
                                Spacer(Modifier.height(16.dp))
                                Button(
                                    onClick = { showImport = true },
                                    enabled = !importing,
                                    shape = RoundedCornerShape(999.dp),
                                    modifier = Modifier.fillMaxWidth().height(50.dp),
                                ) {
                                    Text(
                                        if (importing) tr("importing")
                                        else tr("importSub"),
                                        fontWeight = FontWeight.Bold,
                                    )
                                }
                                Spacer(Modifier.height(10.dp))
                                OutlinedButton(
                                    onClick = { showImport = true },
                                    enabled = !importing,
                                    shape = RoundedCornerShape(999.dp),
                                    modifier = Modifier.fillMaxWidth().height(50.dp),
                                ) { Text(tr("poolBtn")) }
                                Spacer(Modifier.height(8.dp))
                                Text(tr("poolNote"), color = Muted, fontSize = 12.sp)
                                Spacer(Modifier.height(8.dp))
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text(
                                            tr("autoUpdate"), color = Ink,
                                            fontSize = 15.sp,
                                            fontWeight = FontWeight.Bold,
                                        )
                                        Text(
                                            tr("autoUpdateHintAndroid"),
                                            color = Muted, fontSize = 12.sp,
                                        )
                                    }
                                    Switch(
                                        checked = autoUpdate,
                                        onCheckedChange = {
                                            autoUpdate = it
                                            AppSettings.saveAutoUpdate(context, it)
                                        },
                                    )
                                }
                            }
                        }
                    }
                }

                "more" -> {
                    Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = Panel),
                            shape = RoundedCornerShape(28.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(Modifier.padding(20.dp)) {
                                CardHead("sliders", tr("settingsTitle"))
                                Text(tr("language"), color = Muted, fontSize = 13.sp)
                                Spacer(Modifier.height(6.dp))
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    modifier = Modifier.horizontalScroll(
                                        rememberScrollState()
                                    ),
                                ) {
                                    I18n.languages.forEach { (code, label) ->
                                        FilterChip(
                                            selected = lang == code,
                                            onClick = {
                                                lang = code
                                                AppSettings.saveLanguage(context, code)
                                                if (!persistEnabled) {
                                                    val keep = selected
                                                    nodes = demoNodes(code)
                                                    selected = nodes.firstOrNull {
                                                        it.name == keep
                                                    }?.name ?: nodes.first().name
                                                }
                                            },
                                            label = { Text(label, fontSize = 12.sp) },
                                        )
                                    }
                                }
                                Spacer(Modifier.height(14.dp))
                                Text(tr("kernel"), color = Muted, fontSize = 13.sp)
                                Spacer(Modifier.height(6.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    FilterChip(
                                        selected = true,
                                        onClick = {},
                                        label = { Text("sing-box", fontSize = 12.sp) },
                                    )
                                    FilterChip(
                                        selected = false,
                                        onClick = {},
                                        enabled = false,
                                        label = {
                                            Text(
                                                "Clash (mihomo) · " + tr("kernelNext"),
                                                fontSize = 12.sp,
                                            )
                                        },
                                    )
                                }
                                Text(
                                    tr("kernelHint"),
                                    color = Muted, fontSize = 12.sp,
                                )
                            }
                        }
                        Card(
                            colors = CardDefaults.cardColors(containerColor = Panel),
                            shape = RoundedCornerShape(28.dp),
                            modifier = Modifier.fillMaxWidth()
                                .clickable { showAbout = true },
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.padding(20.dp),
                            ) {
                                Image(
                                    painter = painterResource(R.drawable.logo),
                                    contentDescription = "VantaProxy",
                                    modifier = Modifier.size(56.dp)
                                        .clip(RoundedCornerShape(17.dp))
                                        .border(
                                            1.5.dp, AccentBlue3,
                                            RoundedCornerShape(17.dp),
                                        ),
                                    contentScale = ContentScale.Fit,
                                )
                                Spacer(Modifier.width(14.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        tr("aboutTitle"), color = Ink,
                                        fontWeight = FontWeight.Bold, fontSize = 17.sp,
                                    )
                                    Text(
                                        tr("versionLabel", "version" to APP_VERSION),
                                        color = Muted, fontSize = 13.sp,
                                    )
                                }
                                LineIcon("chevRight", Muted, 20.dp)
                            }
                        }
                    }
                }

                else -> {
                    Column(
                        Modifier.weight(1f).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        // Outbound mode: horizontal three-segment capsule.
                        Card(
                            colors = CardDefaults.cardColors(containerColor = Panel),
                            shape = RoundedCornerShape(28.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(Modifier.padding(20.dp)) {
                                CardHead("route", tr("runMode"))
                                Row(
                                    modifier = Modifier.fillMaxWidth()
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(Color(0xFF040A16))
                                        .padding(5.dp),
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                ) {
                                    listOf(
                                        Triple("global", tr("modeGlobal"), tr("modeGlobalHint")),
                                        Triple("rule", tr("modeRule"), tr("modeRuleHint")),
                                        Triple("direct", tr("modeDirect"), tr("modeDirectHint")),
                                    ).forEach { (key, label, hint) ->
                                        val active = mode == key
                                        Column(
                                            horizontalAlignment = Alignment.CenterHorizontally,
                                            modifier = Modifier.weight(1f)
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(
                                                    if (active) AccentBlue
                                                    else Color.Transparent
                                                )
                                                .clickable { mode = key }
                                                .padding(vertical = 10.dp, horizontal = 4.dp),
                                        ) {
                                            Text(
                                                label,
                                                color = if (active) Color.White else Muted,
                                                fontWeight = FontWeight.Bold,
                                                fontSize = 16.sp, maxLines = 1,
                                            )
                                            Text(
                                                hint,
                                                color = if (active) {
                                                    Color(0xFFD6EBFF)
                                                } else {
                                                    Muted
                                                },
                                                fontSize = 10.sp, maxLines = 1,
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Proxy + traffic split row.
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(14.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = Panel),
                                shape = RoundedCornerShape(28.dp),
                                modifier = Modifier.weight(1f)
                                    .clickable { tab = "nodes" },
                            ) {
                                Column(Modifier.padding(18.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        LineIcon("orbit", AccentBlue2, 20.dp)
                                        Spacer(Modifier.width(8.dp))
                                        Text(
                                            tr("proxyCard"), color = AccentBlue2,
                                            fontWeight = FontWeight.Bold, fontSize = 15.sp,
                                            modifier = Modifier.weight(1f),
                                        )
                                        LineIcon("chevRight", Muted, 17.dp)
                                    }
                                    Spacer(Modifier.height(12.dp))
                                    Text(
                                        nodes.size.toString(), color = Ink,
                                        fontWeight = FontWeight.Bold, fontSize = 32.sp,
                                    )
                                    Text(
                                        tr("proxyCount", "count" to "")
                                            .trim(), color = Muted, fontSize = 12.sp,
                                    )
                                    Text(
                                        "AUTO · PROXY", color = Muted, fontSize = 12.sp,
                                    )
                                    if (!selected.isNullOrBlank()) {
                                        Text(
                                            selected!!, color = AccentBlue3,
                                            fontSize = 12.sp, maxLines = 1,
                                        )
                                    }
                                }
                            }
                            Card(
                                colors = CardDefaults.cardColors(containerColor = Panel),
                                shape = RoundedCornerShape(28.dp),
                                modifier = Modifier.weight(1.15f),
                            ) {
                                Column(Modifier.padding(18.dp)) {
                                    CardHead("pulse", tr("trafficCard"))
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(Modifier.weight(1f)) {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                LineIcon("arrowUp", Accent2, 15.dp)
                                                Spacer(Modifier.width(5.dp))
                                                Text(
                                                    tr("upload"), color = Muted,
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.Bold,
                                                )
                                            }
                                            Text(
                                                formatRate(
                                                    if (connected) traffic.upRate else 0.0
                                                ),
                                                color = Ink, fontWeight = FontWeight.Bold,
                                                fontSize = 19.sp, maxLines = 1,
                                            )
                                            Text(
                                                tr(
                                                    "trafficTotal",
                                                    "size" to formatBytes(traffic.upTotal),
                                                ),
                                                color = Muted, fontSize = 11.sp,
                                            )
                                        }
                                        Column(Modifier.weight(1f)) {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                LineIcon("arrowDown", AccentBlue2, 15.dp)
                                                Spacer(Modifier.width(5.dp))
                                                Text(
                                                    tr("download"), color = Muted,
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.Bold,
                                                )
                                            }
                                            Text(
                                                formatRate(
                                                    if (connected) traffic.downRate else 0.0
                                                ),
                                                color = Ink, fontWeight = FontWeight.Bold,
                                                fontSize = 19.sp, maxLines = 1,
                                            )
                                            Text(
                                                tr(
                                                    "trafficTotal",
                                                    "size" to formatBytes(traffic.downTotal),
                                                ),
                                                color = Muted, fontSize = 11.sp,
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Routing rules card.
                        Card(
                            colors = CardDefaults.cardColors(containerColor = Panel),
                            shape = RoundedCornerShape(28.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(Modifier.padding(20.dp)) {
                                CardHead("shield", tr("rulesCard"))
                                Text(
                                    tr("defaultRules"), color = Ink,
                                    fontWeight = FontWeight.Bold, fontSize = 22.sp,
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    // Route rules emitted by SingBoxConfig:
                                    // sniff + hijack-dns + private + push x2.
                                    tr("rulesDetail", "count" to 5),
                                    color = Muted, fontSize = 13.sp,
                                )
                                Text(
                                    tr("noticeBodyAndroid"),
                                    color = Muted, fontSize = 12.sp,
                                )
                            }
                        }
                    }
                }
            }
        }

        // Floating orbit dock.
        Box(
            Modifier.align(Alignment.BottomCenter)
                .padding(bottom = 20.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(Color(0xE60D1A2E))
                .border(1.dp, Color(0x4796CDFF), RoundedCornerShape(999.dp))
                .padding(7.dp)
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                listOf(
                    Triple("home", "orbit", tr("tabOverview")),
                    Triple("config", "layers", tr("navSubs")),
                    Triple("more", "sliders", tr("tabMore")),
                ).forEach { (key, icon, label) ->
                    val active = tab == key || (tab == "nodes" && key == "home")
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.clip(RoundedCornerShape(999.dp))
                            .background(if (active) AccentBlue else Color.Transparent)
                            .clickable { tab = key }
                            .padding(horizontal = 30.dp, vertical = 8.dp),
                    ) {
                        LineIcon(
                            icon,
                            if (active) Color.White else Muted,
                            23.dp,
                        )
                        Text(
                            label,
                            color = if (active) Color.White else Muted,
                            fontSize = 11.sp, fontWeight = FontWeight.Bold,
                        )
                    }
                }
            }
        }
    }

    if (showImport) {
        ImportDialog(
            lang = lang,
            initialUrl = savedSubUrl ?: "",
            onDismiss = { showImport = false },
            onImported = { imported, sourceUrl ->
                if (imported.isNotEmpty()) {
                    nodes = imported
                    selected = imported.first().name
                    persistEnabled = true
                    if (sourceUrl != null) {
                        savedSubUrl = sourceUrl
                        lastSubUpdate = System.currentTimeMillis()
                        AppSettings.saveLastSubUpdate(context, lastSubUpdate)
                    }
                    NodeStore.save(
                        context, imported, imported.first().name, savedSubUrl,
                    )
                    importMessage =
                        UiMsg("importedCount", imported.size.toString())
                }
                showImport = false
            },
        )
    }

    if (showAbout) {
        AboutDialog(lang = lang, onDismiss = { showAbout = false })
    }
}


/** Live traffic sample for the overview card (bytes / bytes-per-second). */
data class TrafficUi(
    val upRate: Double = 0.0,
    val downRate: Double = 0.0,
    val upTotal: Long = 0,
    val downTotal: Long = 0,
)

fun formatRate(bytesPerSec: Double): String {
    val bits = (bytesPerSec * 8).coerceAtLeast(0.0)
    return if (bits >= 1_000_000) {
        String.format("%.2f Mbps", bits / 1_000_000)
    } else {
        "${Math.round(bits / 1000)} Kbps"
    }
}

fun formatBytes(bytes: Long): String {
    val b = bytes.coerceAtLeast(0)
    return when {
        b >= 1024L * 1024 * 1024 ->
            String.format("%.2f GB", b / (1024.0 * 1024 * 1024))
        b >= 1024L * 1024 -> String.format("%.2f MB", b / (1024.0 * 1024))
        b >= 1024L -> String.format("%.1f KB", b / 1024.0)
        else -> "$b B"
    }
}

@Composable
fun CardHead(icon: String, title: String) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.padding(bottom = 14.dp),
    ) {
        LineIcon(icon, AccentBlue2, 21.dp)
        Spacer(Modifier.width(9.dp))
        Text(
            title, color = AccentBlue2,
            fontWeight = FontWeight.Bold, fontSize = 16.sp,
        )
    }
}

/**
 * Original line icons drawn on Canvas (orbit / layers / sliders motif
 * matching the VantaProxy planet logo). No emoji, no copied icon set.
 */
@Composable
fun LineIcon(kind: String, color: Color, size: androidx.compose.ui.unit.Dp) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val sw = w * 0.085f
        val stroke = Stroke(
            width = sw, cap = StrokeCap.Round, join = StrokeJoin.Round,
        )
        fun line(x1: Float, y1: Float, x2: Float, y2: Float) {
            drawLine(
                color, Offset(w * x1, h * y1), Offset(w * x2, h * y2),
                strokeWidth = sw, cap = StrokeCap.Round,
            )
        }
        fun path(points: List<Pair<Float, Float>>, close: Boolean = false) {
            val p = Path()
            points.forEachIndexed { i, (x, y) ->
                if (i == 0) p.moveTo(w * x, h * y) else p.lineTo(w * x, h * y)
            }
            if (close) p.close()
            drawPath(p, color, style = stroke)
        }
        when (kind) {
            "orbit" -> {
                drawCircle(color, radius = w * 0.14f, center = center, style = stroke)
                drawArc(
                    color, startAngle = -200f, sweepAngle = 320f,
                    useCenter = false,
                    topLeft = Offset(w * 0.04f, h * 0.26f),
                    size = Size(w * 0.92f, h * 0.48f), style = stroke,
                )
                drawCircle(color, radius = w * 0.055f, center = Offset(w * 0.86f, h * 0.30f))
            }
            "layers" -> {
                path(listOf(0.5f to 0.12f, 0.9f to 0.34f, 0.5f to 0.56f, 0.1f to 0.34f), close = true)
                path(listOf(0.12f to 0.58f, 0.5f to 0.78f, 0.88f to 0.58f))
                path(listOf(0.12f to 0.74f, 0.5f to 0.94f, 0.88f to 0.74f))
            }
            "sliders" -> {
                line(0.14f, 0.34f, 0.58f, 0.34f)
                line(0.78f, 0.34f, 0.88f, 0.34f)
                drawCircle(color, w * 0.10f, Offset(w * 0.68f, h * 0.34f), style = stroke)
                line(0.14f, 0.68f, 0.32f, 0.68f)
                line(0.52f, 0.68f, 0.88f, 0.68f)
                drawCircle(color, w * 0.10f, Offset(w * 0.42f, h * 0.68f), style = stroke)
            }
            "route" -> {
                drawCircle(color, w * 0.11f, Offset(w * 0.22f, h * 0.80f), style = stroke)
                drawCircle(color, w * 0.11f, Offset(w * 0.78f, h * 0.20f), style = stroke)
                val p = Path().apply {
                    moveTo(w * 0.30f, h * 0.72f)
                    cubicTo(
                        w * 0.55f, h * 0.62f, w * 0.45f, h * 0.38f,
                        w * 0.70f, h * 0.28f,
                    )
                }
                drawPath(p, color, style = stroke)
            }
            "shield" -> {
                path(
                    listOf(
                        0.5f to 0.10f, 0.82f to 0.22f, 0.82f to 0.46f,
                        0.5f to 0.92f, 0.18f to 0.46f, 0.18f to 0.22f,
                    ),
                    close = true,
                )
                path(listOf(0.36f to 0.50f, 0.47f to 0.61f, 0.66f to 0.38f))
            }
            "pulse" -> {
                path(
                    listOf(
                        0.08f to 0.58f, 0.30f to 0.58f, 0.42f to 0.30f,
                        0.58f to 0.76f, 0.68f to 0.58f, 0.92f to 0.58f,
                    )
                )
            }
            "chevDown" -> path(listOf(0.24f to 0.36f, 0.5f to 0.64f, 0.76f to 0.36f))
            "chevRight" -> path(listOf(0.38f to 0.22f, 0.66f to 0.5f, 0.38f to 0.78f))
            "back" -> path(listOf(0.64f to 0.22f, 0.36f to 0.5f, 0.64f to 0.78f))
            "check" -> path(listOf(0.16f to 0.54f, 0.40f to 0.78f, 0.84f to 0.26f))
            "arrowUp" -> {
                line(0.5f, 0.84f, 0.5f, 0.20f)
                path(listOf(0.26f to 0.42f, 0.5f to 0.18f, 0.74f to 0.42f))
            }
            "arrowDown" -> {
                line(0.5f, 0.16f, 0.5f, 0.80f)
                path(listOf(0.26f to 0.58f, 0.5f to 0.82f, 0.74f to 0.58f))
            }
            else -> drawCircle(color, w * 0.3f, center, style = stroke)
        }
    }
}

@Composable
fun AboutDialog(lang: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    fun tr(key: String, vararg vars: Pair<String, Any>): String =
        I18n.t(lang, key, *vars)
    fun open(url: String) {
        runCatching {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse(url))
            )
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("aboutTitle")) },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Image(
                    painter = painterResource(R.drawable.logo),
                    contentDescription = "VantaProxy",
                    modifier = Modifier.size(84.dp)
                        .clip(RoundedCornerShape(24.dp))
                        .border(2.dp, AccentBlue3, RoundedCornerShape(24.dp)),
                    contentScale = ContentScale.Fit,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    tr("aboutVersion", "version" to APP_VERSION),
                    color = AccentBlue, fontWeight = FontWeight.Bold,
                )
                Spacer(Modifier.height(14.dp))
                listOf(
                    "aboutWebsite" to "https://vantaproxy.github.io",
                    "aboutRepo" to "https://github.com/vantaproxy/vantaproxy",
                    "aboutFeedback" to "https://github.com/vantaproxy/vantaproxy/issues",
                ).forEach { (key, url) ->
                    OutlinedButton(
                        onClick = { open(url) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(18.dp),
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(tr(key), color = AccentBlue, fontWeight = FontWeight.Bold)
                            Text(url, color = Muted, fontSize = 11.sp)
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                }
                Text(tr("aboutLicense"), color = Ink, fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                Text(tr("aboutCore"), color = Ink, fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                Text(tr("aboutDisclaimer"), color = Muted, fontSize = 13.sp)
                Spacer(Modifier.height(8.dp))
                Text(tr("aboutAlpha"), color = AccentBlue2, fontSize = 13.sp)
            }
        },
        confirmButton = {
            Button(onClick = onDismiss) { Text(tr("close")) }
        },
    )
}

@Composable
fun ImportDialog(
    lang: String,
    initialUrl: String,
    onDismiss: () -> Unit,
    onImported: (List<Node>, String?) -> Unit,
) {
    var url by remember { mutableStateOf(initialUrl) }
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    fun tr(key: String, vararg vars: Pair<String, Any>): String =
        I18n.t(lang, key, *vars)

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(tr("importTitle")) },
        text = {
            Column {
                OutlinedTextField(
                    value = url, onValueChange = { url = it },
                    label = { Text(tr("subUrl")) }, singleLine = true,
                    enabled = !busy,
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = text, onValueChange = { text = it },
                    label = { Text(tr("pasteLabelYaml")) },
                    minLines = 4, enabled = !busy,
                )
                if (error != null) {
                    Spacer(Modifier.height(10.dp))
                    Text(error!!, color = AccentBlue2, fontSize = 13.sp)
                }
                if (busy) {
                    Spacer(Modifier.height(10.dp))
                    Text(tr("fetchingSub"), color = Muted, fontSize = 13.sp)
                }
                Spacer(Modifier.height(12.dp))
                OutlinedButton(
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        busy = true
                        error = null
                        scope.launch {
                            try {
                                val fetched = withContext(Dispatchers.IO) {
                                    SubscriptionFetcher.fetch(POOL_FILTER_URL)
                                }
                                onImported(fetched, POOL_FILTER_URL)
                            } catch (e: Exception) {
                                error = tr(
                                    "importFail",
                                    "error" to localizeError(lang, e),
                                )
                            } finally {
                                busy = false
                            }
                        }
                    },
                ) { Text(tr("poolBtn")) }
                Spacer(Modifier.height(6.dp))
                Text(tr("poolNote"), color = Muted, fontSize = 12.sp)
            }
        },
        confirmButton = {
            Button(
                enabled = !busy,
                onClick = {
                    val trimmedUrl = url.trim()
                    val trimmedText = text.trim()
                    when {
                        trimmedText.isNotEmpty() -> {
                            val parsed = NodeParser.parseSubscription(trimmedText)
                            if (parsed.isEmpty()) {
                                error = tr("noNodeRecognized")
                            } else {
                                onImported(parsed, null)
                            }
                        }
                        trimmedUrl.isNotEmpty() -> {
                            busy = true
                            error = null
                            scope.launch {
                                try {
                                    val fetched = withContext(Dispatchers.IO) {
                                        SubscriptionFetcher.fetch(trimmedUrl)
                                    }
                                    onImported(fetched, trimmedUrl)
                                } catch (e: Exception) {
                                    error = tr(
                                        "importFail",
                                        "error" to localizeError(lang, e),
                                    )
                                } finally {
                                    busy = false
                                }
                            }
                        }
                        else -> error = tr("fillUrlOrPaste")
                    }
                },
            ) { Text(if (busy) tr("importing") else tr("import")) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) { Text(tr("cancel")) }
        },
    )
}
