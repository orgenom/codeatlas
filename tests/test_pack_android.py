"""The `android` ecosystem pack, on small trees built in ``tmp_path``."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.survey import survey_source


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


_APP = "app/src/main/java/com/acme/shop"
_RES = "app/src/main/res"
_DATA = "core/data/src/main/java/com/acme/shop/data"
_XMLNS = (
    'xmlns:android="http://schemas.android.com/apk/res/android" '
    'xmlns:app="http://schemas.android.com/apk/res-auto" '
    'xmlns:tools="http://schemas.android.com/tools"'
)

_MANIFEST = f"""<?xml version="1.0" encoding="utf-8"?>
<manifest {_XMLNS}>
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <permission android:name="com.acme.shop.permission.READ_ORDERS" />
    <application
        android:name=".ShopApp"
        android:label="@string/app_name">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
        <activity
            android:name=".ui.OrderActivity"
            android:exported="true">
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" />
                <data android:scheme="acme" />
                <data android:host="shop.acme.example" android:pathPrefix="/orders" />
            </intent-filter>
        </activity>
        <activity android:name=".ui.SettingsActivity" android:exported="false" />
        <service
            android:name=".push.PushService"
            android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
        <service android:name=".sync.SyncService" android:exported="false" />
        <receiver
            android:name=".sync.BootReceiver"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="com.acme.shop.ACTION_REMIND" />
            </intent-filter>
        </receiver>
        <provider
            android:name="com.acme.shop.data.OrderProvider"
            android:authorities="com.acme.shop.orders"
            android:exported="true" />
        <provider
            android:name="androidx.startup.InitializationProvider"
            android:authorities="${{applicationId}}.androidx-startup" />
    </application>
</manifest>
"""

#: A Gradle build of three modules: the app, a library, and a dynamic feature.
SHOP = {
    "settings.gradle.kts": (
        'rootProject.name = "shop"\ninclude(":app", ":core:data", ":feature:returns")\n'
    ),
    # `apply false` puts the plugins on the classpath. The root is not an Android module.
    "build.gradle.kts": (
        "plugins {\n"
        '    id("com.android.application") version "8.5.0" apply false\n'
        "    alias(libs.plugins.android.library) apply false\n}\n"
    ),
    "gradle/libs.versions.toml": (
        '[versions]\nagp = "8.5.0"\n\n[libraries]\n'
        'room-runtime = { module = "androidx.room:room-runtime", version = "2.6.1" }\n'
        'retrofit = { module = "com.squareup.retrofit2:retrofit", version = "2.11.0" }\n\n'
        "[plugins]\n"
        'android-library = { id = "com.android.library", version.ref = "agp" }\n'
        'hilt = { id = "com.google.dagger.hilt.android", version = "2.51" }\n'
    ),
    "local.properties": "sdk.dir=/opt/android-sdk\n",
    "app/build.gradle.kts": (
        "plugins {\n"
        '    id("com.android.application")\n'
        '    id("org.jetbrains.kotlin.android")\n'
        "    alias(libs.plugins.hilt)\n}\n\n"
        "android {\n"
        '    namespace = "com.acme.shop"\n'
        "    compileSdk = 34\n\n"
        "    defaultConfig {\n"
        '        applicationId = "com.acme.shop.app"\n'
        "        minSdk = 24\n"
        "        targetSdk = 34\n"
        '        buildConfigField("String", "API_URL", "\\"https://api.acme.example/\\"")\n'
        "    }\n\n"
        "    signingConfigs {\n"
        '        create("upload") {\n'
        '            storePassword = System.getenv("SHOP_STORE_PASSWORD")\n'
        "        }\n    }\n\n"
        "    buildTypes {\n"
        "        release {\n            isMinifyEnabled = true\n        }\n"
        '        create("staging") {\n            initWith(getByName("debug"))\n        }\n'
        "    }\n\n"
        '    flavorDimensions += "tier"\n'
        "    productFlavors {\n"
        '        create("free") {\n            dimension = "tier"\n        }\n'
        '        create("paid") {\n            dimension = "tier"\n        }\n'
        "    }\n\n"
        "    buildFeatures {\n        compose = true\n        viewBinding = true\n    }\n"
        '    dynamicFeatures += setOf(":feature:returns")\n'
        "}\n\n"
        "dependencies {\n"
        '    implementation(project(":core:data"))\n'
        '    implementation("androidx.work:work-runtime-ktx:2.9.0")\n'
        '    implementation("com.google.firebase:firebase-messaging:24.0.0")\n'
        '    implementation("androidx.navigation:navigation-compose:2.7.7")\n'
        "}\n"
    ),
    "app/src/main/AndroidManifest.xml": _MANIFEST,
    "app/src/debug/AndroidManifest.xml": (
        f"<manifest {_XMLNS}>\n    <application>\n"
        '        <activity android:name=".debug.DebugMenuActivity" android:exported="false" />\n'
        "    </application>\n</manifest>\n"
    ),
    "app/src/paid/java/com/acme/shop/Paid.kt": "package com.acme.shop\n\nobject Paid\n",
    f"{_APP}/ShopApp.kt": (
        "package com.acme.shop\n\nimport android.app.Application\n"
        "import dagger.hilt.android.HiltAndroidApp\n\n"
        "@HiltAndroidApp\nclass ShopApp : Application() {\n"
        "    override fun onCreate() {\n        super.onCreate()\n    }\n}\n"
    ),
    f"{_APP}/MainActivity.kt": (
        "package com.acme.shop\n\nimport androidx.activity.ComponentActivity\n"
        "import com.acme.shop.databinding.ActivityMainBinding\n"
        "import com.acme.shop.ui.ShopNavHost\n\n"
        "@AndroidEntryPoint\nclass MainActivity : ComponentActivity() {\n"
        "    private lateinit var binding: ActivityMainBinding\n\n"
        "    override fun onCreate(savedInstanceState: Bundle?) {\n"
        "        super.onCreate(savedInstanceState)\n"
        "        setContent {\n            ShopNavHost()\n        }\n    }\n}\n"
    ),
    f"{_APP}/ui/ShopNavHost.kt": (
        "package com.acme.shop.ui\n\nimport androidx.navigation.compose.NavHost\n\n"
        "@Composable\nfun ShopNavHost() {\n"
        "    val nav = rememberNavController()\n"
        '    NavHost(navController = nav, startDestination = "home") {\n'
        '        composable("home") { HomeScreen(onOpen = { nav.navigate("order/$it") }) }\n'
        '        composable(route = "order/{id}") { OrderScreen() }\n'
        "    }\n}\n"
    ),
    f"{_APP}/ui/OrderActivity.kt": (
        "package com.acme.shop.ui\n\nimport com.acme.shop.R\n\n"
        "class OrderActivity : AppCompatActivity() {\n"
        "    override fun onCreate(savedInstanceState: Bundle?) {\n"
        "        super.onCreate(savedInstanceState)\n"
        "        setContentView(R.layout.activity_order)\n    }\n}\n"
    ),
    f"{_APP}/ui/SettingsActivity.kt": (
        "package com.acme.shop.ui\n\nclass SettingsActivity : AppCompatActivity()\n"
    ),
    f"{_APP}/ui/HomeFragment.kt": "package com.acme.shop.ui\n\nclass HomeFragment : Fragment()\n",
    f"{_APP}/ui/DetailFragment.kt": (
        "package com.acme.shop.ui\n\nclass DetailFragment : Fragment()\n"
    ),
    f"{_APP}/ui/ChartView.kt": (
        "package com.acme.shop.ui\n\nclass ChartView(context: Context) : View(context)\n"
    ),
    f"{_APP}/push/PushService.kt": (
        "package com.acme.shop.push\n\n"
        "class PushService : FirebaseMessagingService() {\n"
        "    override fun onMessageReceived(message: RemoteMessage) {\n    }\n\n"
        "    fun topics() {\n"
        '        FirebaseMessaging.getInstance().subscribeToTopic("offers")\n    }\n}\n'
    ),
    f"{_APP}/sync/SyncService.kt": "package com.acme.shop.sync\n\nclass SyncService : Service()\n",
    f"{_APP}/sync/BootReceiver.kt": (
        "package com.acme.shop.sync\n\n"
        "class BootReceiver : BroadcastReceiver() {\n"
        "    override fun onReceive(context: Context, intent: Intent) {\n"
        '        val remind = Intent("com.acme.shop.ACTION_REMIND")\n'
        "        val alarmManager = context.getSystemService(AlarmManager::class.java)\n"
        "        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, 0L, pending)\n"
        "        WorkManager.getInstance(context)\n"
        '            .enqueueUniquePeriodicWork("order-sync", ExistingPeriodicWorkPolicy.KEEP, request)\n'
        '        context.getSharedPreferences("shop_prefs", 0)\n'
        "    }\n}\n"
    ),
    f"{_APP}/sync/SyncWorker.kt": (
        "package com.acme.shop.sync\n\n"
        "@HiltWorker\nclass SyncWorker @AssistedInject constructor(\n"
        "    @Assisted context: Context,\n    @Assisted params: WorkerParameters,\n"
        ") : CoroutineWorker(context, params) {\n"
        "    override suspend fun doWork(): Result = Result.success()\n}\n"
    ),
    f"{_APP}/di/NetworkModule.kt": (
        "package com.acme.shop.di\n\nimport com.acme.shop.data.OrderApi\n\n"
        "@Module\n@InstallIn(SingletonComponent::class)\nobject NetworkModule {\n"
        "    @Provides\n    fun api(): OrderApi = Retrofit.Builder()\n"
        '        .baseUrl("https://api.acme.example/")\n'
        "        .build().create(OrderApi::class.java)\n}\n"
    ),
    f"{_RES}/layout/activity_main.xml": (
        f'<LinearLayout {_XMLNS}\n    tools:context=".MainActivity">\n'
        '    <include layout="@layout/view_header" />\n'
        '    <com.acme.shop.ui.ChartView\n        android:layout_width="match_parent" />\n'
        "    <androidx.fragment.app.FragmentContainerView\n"
        '        android:name="androidx.navigation.fragment.NavHostFragment"\n'
        '        app:navGraph="@navigation/nav_graph" />\n'
        "</LinearLayout>\n"
    ),
    f"{_RES}/layout/activity_order.xml": (
        f"<layout {_XMLNS}>\n    <data>\n"
        '        <variable name="order" type="com.acme.shop.data.Order" />\n'
        "    </data>\n    <TextView />\n</layout>\n"
    ),
    f"{_RES}/layout-land/activity_order.xml": f"<layout {_XMLNS}>\n    <TextView />\n</layout>\n",
    f"{_RES}/layout/view_header.xml": f"<TextView {_XMLNS} />\n",
    f"{_RES}/navigation/nav_graph.xml": (
        f'<navigation {_XMLNS}\n    app:startDestination="@id/home">\n'
        "    <fragment\n"
        '        android:id="@+id/home"\n'
        '        android:name="com.acme.shop.ui.HomeFragment">\n'
        '        <action android:id="@+id/to_detail" app:destination="@id/detail" />\n'
        "    </fragment>\n"
        "    <fragment\n"
        '        android:id="@+id/detail"\n'
        '        android:name="com.acme.shop.ui.DetailFragment">\n'
        '        <argument android:name="orderId" app:argType="string" />\n'
        '        <deepLink app:uri="acme://detail/{orderId}" />\n'
        "    </fragment>\n"
        '    <activity android:id="@+id/settings" android:name=".ui.SettingsActivity" />\n'
        "</navigation>\n"
    ),
    f"{_RES}/values/strings.xml": (
        '<resources>\n    <string name="app_name">Shop</string>\n</resources>\n'
    ),
    "app/build/intermediates/merged/AndroidManifest.xml": "<manifest />\n",
    "app/release/app-release.apk": "PK",
    "app/release/app-release.aab": "PK",
    "captures/heap.hprof": "x",
    "core/data/build.gradle.kts": (
        "plugins {\n    alias(libs.plugins.android.library)\n}\n\n"
        'android {\n    namespace = "com.acme.shop.data"\n    compileSdk = 34\n}\n\n'
        "dependencies {\n    implementation(libs.room.runtime)\n    implementation(libs.retrofit)\n}\n"
    ),
    f"{_DATA}/Order.kt": (
        "package com.acme.shop.data\n\nimport androidx.room.Entity\n\n"
        '@Entity(tableName = "orders")\ndata class Order(val id: Long)\n'
    ),
    f"{_DATA}/Customer.kt": (
        "package com.acme.shop.data\n\nimport androidx.room.Entity\n\n"
        "@Entity\ndata class Customer(val id: Long)\n"
    ),
    f"{_DATA}/OrderDao.kt": (
        "package com.acme.shop.data\n\nimport androidx.room.Dao\n\n"
        "@Dao\ninterface OrderDao {\n"
        '    @Query("SELECT * FROM orders")\n    fun all(): List<Order>\n}\n'
    ),
    f"{_DATA}/ShopDatabase.kt": (
        "package com.acme.shop.data\n\nimport androidx.room.Database\n\n"
        "@Database(\n    entities = [Order::class, Customer::class],\n    version = 3,\n)\n"
        "abstract class ShopDatabase : RoomDatabase() {\n"
        "    abstract fun orders(): OrderDao\n\n"
        "    companion object {\n"
        "        fun open(context: Context) =\n"
        '            Room.databaseBuilder(context, ShopDatabase::class.java, "shop.db").build()\n'
        "    }\n}\n"
    ),
    f"{_DATA}/OrderApi.kt": (
        "package com.acme.shop.data\n\ninterface OrderApi {\n"
        '    @GET("orders/{id}")\n    suspend fun order(@Path("id") id: Long): Order\n\n'
        '    @POST("orders")\n    suspend fun create(@Body order: Order): Order\n}\n'
    ),
    f"{_DATA}/OrderProvider.kt": (
        "package com.acme.shop.data\n\nclass OrderProvider : ContentProvider()\n"
    ),
    "feature/returns/build.gradle": (
        "plugins {\n    id 'com.android.dynamic-feature'\n}\n\n"
        "android {\n    namespace 'com.acme.shop.returns'\n    compileSdkVersion 34\n"
        "    defaultConfig {\n        minSdkVersion 24\n    }\n"
        "    dataBinding {\n        enabled = true\n    }\n}\n\n"
        "dependencies {\n    implementation project(':app')\n"
        "    implementation 'io.insert-koin:koin-android:3.5.6'\n}\n"
    ),
    "feature/returns/src/main/AndroidManifest.xml": (
        f"<manifest {_XMLNS}>\n    <application>\n"
        '        <activity android:name=".ReturnsActivity" />\n'
        "    </application>\n</manifest>\n"
    ),
    "feature/returns/src/main/java/com/acme/shop/returns/ReturnsActivity.java": (
        "package com.acme.shop.returns;\n\n"
        "public class ReturnsActivity extends AppCompatActivity {\n}\n"
    ),
    "feature/returns/src/main/java/com/acme/shop/returns/ReturnsModule.kt": (
        "package com.acme.shop.returns\n\n"
        "val returnsModule = module {\n    single { ReturnsRepository() }\n}\n"
    ),
}


def _survey(tmp_path: Path, files: dict[str, str]) -> dict[str, Any]:
    return survey_source("s", _tree_of(tmp_path, files))


def _units(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(u["kind"], u["path"]): u for u in result["units"]}


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[str]:
    return {x["value"] for x in _rows(result, kind)}


def _rows(result: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """Literals of a kind. Tables and collections a file defines are ``tables`` findings."""
    tables = [{**t, "value": t["name"]} for t in result.get("tables", []) if t["kind"] == kind]
    return [x for x in result["literals"] if x["kind"] == kind] + tables


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


def test_present_with_jvm_and_guide(tmp_path: Path) -> None:
    result = _survey(tmp_path, SHOP)
    packs = {p["name"]: p for p in result["ecosystems"]}
    assert "android" in packs and "jvm" in packs
    assert packs["android"]["guide"]


def test_absent_on_a_plain_jvm_build(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "settings.gradle.kts": 'rootProject.name = "tool"\n',
            "build.gradle.kts": 'plugins {\n    id("application")\n}\n',
            "src/main/kotlin/Main.kt": "fun main() {\n}\n",
            # XML and a `res` folder alone prove nothing.
            "src/main/res/layout/activity_main.xml": "<LinearLayout />\n",
            "local.properties": "a=b\n",
        },
    )
    assert "android" not in {p["name"] for p in result["ecosystems"]}
    assert not [u for u in result["units"] if u["kind"].startswith("android")]
    assert "local.properties" in result["files"], "the ignore applies only where Android is"


def test_present_by_manifest_alone(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "host/AndroidManifest.xml": (
                f'<manifest {_XMLNS} package="com.acme.host">\n    <application>\n'
                '        <activity android:name=".HostActivity">\n            <intent-filter>\n'
                '                <action android:name="android.intent.action.MAIN" />\n'
                '                <category android:name="android.intent.category.LAUNCHER" />\n'
                "            </intent-filter>\n        </activity>\n"
                "    </application>\n</manifest>\n"
            ),
            "host/src/com/acme/host/HostActivity.java": (
                "package com.acme.host;\n\npublic class HostActivity extends Activity {\n}\n"
            ),
        },
    )
    assert "android" in {p["name"] for p in result["ecosystems"]}
    unit = _units(result)[("android-module", "host")]
    assert unit["manifest"] == "host/AndroidManifest.xml"
    assert unit["detail"]["namespace"] == "com.acme.host"
    assert unit["detail"]["launcher"] == "com.acme.host.HostActivity"
    # The legacy `package` attribute resolves the relative class name.
    launcher = _entries(result)[("android-launcher", "host/src/com/acme/host/HostActivity.java")]
    assert launcher["trigger_kind"] == "person" and launcher["line"] == 3


def test_units_say_app_library_and_dynamic_feature(tmp_path: Path) -> None:
    units = _units(_survey(tmp_path, SHOP))
    # One Android unit beside each module's gradle-project unit, and none for the root,
    # whose plugins are `apply false`.
    assert ("gradle-project", "app") in units and ("gradle-project", ".") in units
    assert not [key for key in units if key[0].startswith("android") and key[1] == "."]
    app = units[("android-app", "app")]
    assert app["name"] == "app" and app["manifest"] == "app/build.gradle.kts"
    assert app["tech"] == ["android", "compose"]
    detail = app["detail"]
    assert detail["plugin"] == "com.android.application"
    assert detail["namespace"] == "com.acme.shop"
    assert detail["application_id"] == "com.acme.shop.app"
    assert (detail["min_sdk"], detail["target_sdk"], detail["compile_sdk"]) == (24, 34, 34)
    assert detail["build_types"] == ["release", "staging"]
    assert detail["flavors"] == ["free", "paid"]
    assert detail["flavor_dimensions"] == ["tier"]
    assert detail["source_sets"] == ["debug", "paid"]
    assert detail["features"] == ["compose", "viewBinding"]
    assert detail["uses"] == ["hilt", "workmanager", "navigation", "firebase-messaging"]
    assert detail["dynamic_features"] == [":feature:returns"]
    library = units[("android-library", "core/data")]
    # The plugin came through the version catalog alias.
    assert library["detail"]["plugin"] == "com.android.library"
    assert library["detail"]["uses"] == ["room", "retrofit"]
    feature = units[("android-dynamic-feature", "feature/returns")]
    assert feature["detail"]["namespace"] == "com.acme.shop.returns"
    assert feature["detail"]["min_sdk"] == 24
    assert feature["detail"]["features"] == ["dataBinding"]
    assert feature["detail"]["uses"] == ["koin"]


def test_unit_detail_from_manifest_and_resources(tmp_path: Path) -> None:
    detail = _units(_survey(tmp_path, SHOP))[("android-app", "app")]["detail"]
    assert detail["manifest"] == "app/src/main/AndroidManifest.xml"
    assert detail["application"] == "com.acme.shop.ShopApp"
    assert detail["launcher"] == "com.acme.shop.MainActivity"
    # The debug source set's manifest adds one activity.
    assert detail["components"] == {"activities": 4, "providers": 2, "receivers": 1, "services": 2}
    assert detail["exported"] == ["BootReceiver", "OrderActivity", "OrderProvider"]
    assert detail["resources"] == {"layout": 4, "navigation": 1, "values": 1}
    assert detail["navigation"] == {
        "graphs": ["app/src/main/res/navigation/nav_graph.xml"],
        "destinations": 3,
        "actions": 1,
    }
    assert detail["data_binding_layouts"] == 2


def test_manifest_entries_point_at_source(tmp_path: Path) -> None:
    entries = _entries(_survey(tmp_path, SHOP))
    application = entries[("android-application", f"{_APP}/ShopApp.kt")]
    assert application["name"] == "com.acme.shop.ShopApp"
    assert application["trigger_kind"] == "lifecycle" and application["line"] == 7
    launcher = entries[("android-launcher", f"{_APP}/MainActivity.kt")]
    assert launcher["trigger_kind"] == "person" and launcher["line"] == 8
    link = entries[("android-deep-link", f"{_APP}/ui/OrderActivity.kt")]
    assert link["trigger_kind"] == "request" and link["count"] == 2
    assert "https://shop.acme.example/orders" in link["trigger"]
    receiver = entries[("android-receiver", f"{_APP}/sync/BootReceiver.kt")]
    assert receiver["trigger_kind"] == "event"
    assert "BOOT_COMPLETED, ACTION_REMIND" in receiver["trigger"]
    assert "Exported" in receiver["trigger"]
    service = entries[("android-service", f"{_APP}/sync/SyncService.kt")]
    assert service["trigger_kind"] == "event" and "Exported" not in service["trigger"]
    # A class in another module, written in full.
    provider = entries[("android-provider", f"{_DATA}/OrderProvider.kt")]
    assert provider["trigger_kind"] == "request"
    assert "content://com.acme.shop.orders" in provider["trigger"]
    # A component from a dependency has no source here: the manifest line is the evidence.
    startup = entries[("android-provider", "app/src/main/AndroidManifest.xml")]
    assert startup["name"] == "androidx.startup.InitializationProvider"
    # Activities nothing outside can start are not entries.
    whats = {(e["what"], e["name"]) for e in entries.values()}
    assert not [w for w in whats if w[1].endswith(("SettingsActivity", "DebugMenuActivity"))]
    assert not [w for w in whats if w[1].endswith("ReturnsActivity")]


def test_line_pattern_entries(tmp_path: Path) -> None:
    result = _survey(tmp_path, SHOP)
    entries = _entries(result)
    assert entries[("compose-ui", f"{_APP}/MainActivity.kt")]["trigger_kind"] == "lifecycle"
    assert entries[("compose-nav-host", f"{_APP}/ui/ShopNavHost.kt")]["trigger_kind"] == "person"
    assert entries[("background-work", f"{_APP}/sync/SyncWorker.kt")]["trigger_kind"] == "timer"
    assert entries[("schedule", f"{_APP}/sync/BootReceiver.kt")]["trigger_kind"] == "timer"
    hilt = entries[("di-wiring", f"{_APP}/di/NetworkModule.kt")]
    assert hilt["trigger_kind"] == "lifecycle"
    koin = "feature/returns/src/main/java/com/acme/shop/returns/ReturnsModule.kt"
    assert ("di-wiring", koin) in entries
    # The FCM service is in the manifest and in source: one candidate, not two.
    push = [e for e in result["entry_points"] if e["what"] == "message-listener"]
    assert [(e["path"], e["trigger_kind"]) for e in push] == [
        (f"{_APP}/push/PushService.kt", "event")
    ]


def test_literals(tmp_path: Path) -> None:
    result = _survey(tmp_path, SHOP)
    assert _literals(result, "android-permission") == {
        "android.permission.INTERNET",
        "android.permission.POST_NOTIFICATIONS",
    }
    assert _literals(result, "android-permission-defined") == {
        "com.acme.shop.permission.READ_ORDERS"
    }
    assert _literals(result, "android-deep-link") == {
        "https://shop.acme.example/orders",
        "acme://shop.acme.example/orders",
        "acme://detail/{orderId}",
    }
    assert _literals(result, "android-authority") == {
        "com.acme.shop.orders",
        "${applicationId}.androidx-startup",
    }
    assert _literals(result, "android-action") == {
        "android.intent.action.BOOT_COMPLETED",
        "com.acme.shop.ACTION_REMIND",
        "com.google.firebase.MESSAGING_EVENT",
    }
    # The action is listed at both ends: the manifest's filter and the code that sends it.
    remind = {x["path"] for x in result["literals"] if x["value"] == "com.acme.shop.ACTION_REMIND"}
    assert remind == {"app/src/main/AndroidManifest.xml", f"{_APP}/sync/BootReceiver.kt"}
    assert _literals(result, "android-nav-route") == {"home", "order/{id}", "order/$it"}
    assert _literals(result, "http-call") == {
        "orders/{id}",
        "orders",
        "https://api.acme.example/",
    }
    call = next(x for x in result["literals"] if x["value"] == "orders/{id}")
    assert call["role"] == "consumer" and call["detail"] == {"method": "GET"}
    assert _literals(result, "job") == {"order-sync"}
    assert _literals(result, "topic") == {"offers"}
    assert _literals(result, "android-prefs") == {"shop_prefs"}
    assert _literals(result, "config-key") == {"API_URL"}
    assert _literals(result, "env") == {"SHOP_STORE_PASSWORD"}
    # Room: the stated name, and the class name where none is stated.
    assert _literals(result, "table") == {"orders", "Customer"}
    permission = next(x for x in result["literals"] if x["value"].endswith("INTERNET"))
    assert (permission["path"], permission["line"]) == ("app/src/main/AndroidManifest.xml", 3)


def test_room_database_is_a_runtime_store(tmp_path: Path) -> None:
    result = _survey(tmp_path, SHOP)
    stores = [r for r in result["runtime"] if r["kind"] == "datastore"]
    assert len(stores) == 1
    store = stores[0]
    assert store["name"] == "shop.db" and store["path"] == f"{_DATA}/ShopDatabase.kt"
    assert store["line"] == 9
    assert store["detail"] == {
        "engine": "sqlite",
        "database": "shop.db",
        "proof": "room @Database",
        "database_class": "ShopDatabase",
        "entities": ["Order", "Customer"],
        "version": 3,
        "daos": ["OrderDao"],
    }


def test_references_resolve_to_paths(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, SHOP))
    manifest = "app/src/main/AndroidManifest.xml"
    # Relative names against the module's namespace, a full name into another module.
    assert refs[(manifest, f"{_APP}/ShopApp.kt")] == "path"
    assert refs[(manifest, f"{_APP}/MainActivity.kt")] == "path"
    assert refs[(manifest, f"{_APP}/ui/OrderActivity.kt")] == "path"
    assert refs[(manifest, f"{_APP}/push/PushService.kt")] == "path"
    assert refs[(manifest, f"{_DATA}/OrderProvider.kt")] == "path"
    feature = "feature/returns/src/main"
    assert (
        f"{feature}/AndroidManifest.xml",
        f"{feature}/java/com/acme/shop/returns/ReturnsActivity.java",
    ) in refs
    # Layouts: tools:context, a custom view tag, an include, a nav graph, a data-binding type.
    main = f"{_RES}/layout/activity_main.xml"
    assert (main, f"{_APP}/MainActivity.kt") in refs
    assert (main, f"{_APP}/ui/ChartView.kt") in refs
    assert (main, f"{_RES}/layout/view_header.xml") in refs
    assert (main, f"{_RES}/navigation/nav_graph.xml") in refs
    assert (f"{_RES}/layout/activity_order.xml", f"{_DATA}/Order.kt") in refs
    # Navigation destinations are references to the fragments and activities they show.
    graph = f"{_RES}/navigation/nav_graph.xml"
    assert (graph, f"{_APP}/ui/HomeFragment.kt") in refs
    assert (graph, f"{_APP}/ui/DetailFragment.kt") in refs
    assert (graph, f"{_APP}/ui/SettingsActivity.kt") in refs
    # Code to layout: `R.layout.x` reaches every variant, a binding class reaches its layout.
    order = f"{_APP}/ui/OrderActivity.kt"
    assert refs[(order, f"{_RES}/layout/activity_order.xml")] == "path"
    assert (order, f"{_RES}/layout-land/activity_order.xml") in refs
    assert refs[(f"{_APP}/MainActivity.kt", main)] == "name"
    # Permissions, actions and argument names share `android:name` and resolve to nothing.
    assert all(source != manifest or target.endswith((".kt", ".java")) for source, target in refs)


def test_ignores_and_languages(tmp_path: Path) -> None:
    result = _survey(tmp_path, SHOP)
    dropped = {(d["rule"], d["path"]) for d in result["ignored"]}
    assert ("android pack", "local.properties") in dropped
    assert ("android pack", "captures/") in dropped or any(
        rule == "android pack" and path.startswith("captures") for rule, path in dropped
    )
    assert any(rule == "android pack" and path.endswith(".apk") for rule, path in dropped)
    assert any(rule == "android pack" and path.endswith(".aab") for rule, path in dropped)
    for gone in (
        "local.properties",
        "captures/heap.hprof",
        "app/release/app-release.apk",
        "app/release/app-release.aab",
        "app/build/intermediates/merged/AndroidManifest.xml",  # `build` is the jvm pack's
    ):
        assert gone not in result["files"]
    languages = {row["language"]: row for row in result["languages"]}
    assert languages["android-manifest"]["role"] == "config"
    assert languages["android-manifest"]["files"] == 3
    assert languages["android-layout"]["role"] == "markup"
    assert languages["android-layout"]["files"] == 4
    assert languages["android-navigation"]["role"] == "config"
    assert languages["android-values"]["role"] == "data"
    assert not languages["android-layout"]["code"]


def test_convention_plugin_and_kmp_source_set(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "settings.gradle.kts": 'include(":feature:cart", ":shared", ":tools")\n',
            "gradle/libs.versions.toml": (
                "[plugins]\n"
                'android-application = { id = "com.android.application", version = "8.5.0" }\n'
                'acme-android-library = { id = "acme.android.library" }\n'
            ),
            # A convention plugin named after the Android plugin it applies.
            "feature/cart/build.gradle.kts": (
                "plugins {\n    alias(libs.plugins.acme.android.library)\n}\n"
            ),
            # No recognisable plugin, but an `android { }` block: an Android module of unknown kind.
            "shared/build.gradle.kts": (
                'plugins {\n    id("acme.kmp")\n}\n\n'
                'android {\n    namespace = "com.acme.shared"\n}\n'
            ),
            "shared/src/androidMain/AndroidManifest.xml": (
                f"<manifest {_XMLNS}>\n    <application>\n"
                '        <receiver android:name=".TickReceiver" android:exported="false" />\n'
                "    </application>\n</manifest>\n"
            ),
            "shared/src/androidMain/kotlin/com/acme/shared/TickReceiver.kt": (
                "package com.acme.shared\n\nclass TickReceiver : BroadcastReceiver()\n"
            ),
            "shared/src/commonMain/kotlin/com/acme/shared/Clock.kt": (
                "package com.acme.shared\n\nexpect class Clock\n"
            ),
            # A plain JVM module in the same build gets no Android unit.
            "tools/build.gradle.kts": 'plugins {\n    id("application")\n}\n',
        },
    )
    units = _units(result)
    assert units[("android-library", "feature/cart")]["detail"]["plugin"] == "acme.android.library"
    shared = units[("android-module", "shared")]
    assert shared["detail"]["namespace"] == "com.acme.shared"
    assert shared["detail"]["source_sets"] == ["androidMain", "commonMain"]
    assert shared["detail"]["manifest"] == "shared/src/androidMain/AndroidManifest.xml"
    assert not [key for key in units if key[0].startswith("android") and key[1] == "tools"]
    receiver = "shared/src/androidMain/kotlin/com/acme/shared/TickReceiver.kt"
    assert ("android-receiver", receiver) in _entries(result)
    assert ("shared/src/androidMain/AndroidManifest.xml", receiver) in _refs(result)


def test_malformed_manifest_is_survived(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "app/build.gradle": "apply plugin: 'com.android.application'\n",
            "app/src/main/AndroidManifest.xml": (
                '<manifest package="com.acme.broken">\n<<<<<<< HEAD\n'
                '    <activity android:name=".Main" />\n'
            ),
            "app/src/main/java/com/acme/broken/Main.java": (
                "package com.acme.broken;\n\npublic class Main {\n}\n"
            ),
        },
    )
    unit = _units(result)[("android-app", "app")]
    assert unit["detail"]["plugin"] == "com.android.application"
    assert "components" not in unit["detail"]
    # The line pattern still links the class the broken manifest names.
    assert (
        "app/src/main/AndroidManifest.xml",
        "app/src/main/java/com/acme/broken/Main.java",
    ) in _refs(result)
