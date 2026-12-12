"""The dart, flutter, dart_shelf and dart_frog ecosystem packs, on small trees built in ``tmp_path``."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems, pack_ignore
from codeatlas.explore.survey import survey_source

APP = {
    "pubspec.yaml": (
        "name: shop_app\n"
        "description: A shop.\n"
        "publish_to: none\n"
        "version: 1.2.0+7\n\n"
        "environment:\n"
        '  sdk: ">=3.4.0 <4.0.0"\n'
        '  flutter: ">=3.22.0"\n\n'
        "dependencies:\n"
        "  flutter:\n"
        "    sdk: flutter\n"
        "  go_router: ^14.0.0\n"
        "  flutter_riverpod: ^2.5.0\n"
        "  shop_core:\n"
        "    path: packages/shop_core\n"
        "  battery_plugin: {path: packages/battery_plugin}\n\n"
        "dev_dependencies:\n"
        "  flutter_test:\n"
        "    sdk: flutter\n"
        "  build_runner: ^2.4.0\n\n"
        "flutter:\n"
        "  uses-material-design: true\n"
        "  assets:\n"
        "    - assets/images/\n"
        "    - assets/config.json   # settings\n"
        "  fonts:\n"
        "    - family: Inter\n"
        "      fonts:\n"
        "        - asset: assets/fonts/Inter-Regular.ttf\n"
        "        - asset: assets/fonts/Inter-Bold.ttf\n"
        "          weight: 700\n"
    ),
    "lib/main.dart": (
        "import 'dart:async';\n\n"
        "import 'package:flutter/material.dart';\n"
        "import 'package:shop_app/app.dart';\n"
        "import 'package:shop_core/shop_core.dart';\n"
        "import 'firebase_options.dart';\n\n"
        "Future<void> main() async {\n"
        "  WidgetsFlutterBinding.ensureInitialized();\n"
        "  const api = String.fromEnvironment('API_URL', defaultValue: 'http://localhost');\n"
        "  const debug = bool.fromEnvironment('SHOP_DEBUG');\n"
        "  runApp(const ShopApp());\n"
        "}\n\n"
        "@pragma('vm:entry-point')\n"
        "Future<void> onBackgroundMessage(Object message) async {}\n"
    ),
    "lib/main_dev.dart": (
        "import 'package:flutter/material.dart';\nimport 'app.dart';\n\nvoid main() => runApp(const ShopApp());\n"
    ),
    "lib/app.dart": (
        "import 'package:flutter/material.dart';\n"
        "import 'router/app_router.dart';\n\n"
        "class ShopApp extends StatelessWidget {\n"
        "  const ShopApp({super.key});\n"
        "  @override\n"
        "  Widget build(BuildContext context) => MaterialApp.router(routerConfig: router);\n"
        "}\n"
    ),
    "lib/router/app_router.dart": (
        "import 'package:go_router/go_router.dart';\n"
        "import '../features/cart/cart_page.dart';\n"
        "import '../features/home/home_page.dart';\n\n"
        "final router = GoRouter(\n"
        "  routes: [\n"
        "    GoRoute(path: '/', builder: (context, state) => const HomePage()),\n"
        "    GoRoute(\n"
        "      path: '/cart',\n"
        "      builder: (context, state) => const CartPage(),\n"
        "      routes: [GoRoute(path: 'item/:id', builder: (c, s) => const CartPage())],\n"
        "    ),\n"
        "  ],\n"
        ");\n"
    ),
    "lib/router/legacy_routes.dart": (
        "import 'package:flutter/material.dart';\n\n"
        "final app = MaterialApp(\n"
        "  routes: {\n"
        "    '/legacy': (context) => const Placeholder(),\n"
        "    '/about': (BuildContext context) => const Placeholder(),\n"
        "  },\n"
        "  onGenerateRoute: (settings) {\n"
        "    switch (settings.name) {\n"
        "      case '/settings':\n"
        "        return null;\n"
        "      case 'not-a-route':\n"
        "        return null;\n"
        "    }\n"
        "    return null;\n"
        "  },\n"
        ");\n"
    ),
    "lib/features/home/home_page.dart": (
        "import 'package:flutter/material.dart';\n"
        "import 'package:flutter/services.dart';\n\n"
        "class HomePage extends StatelessWidget {\n"
        "  const HomePage({super.key});\n"
        "  static const _battery = MethodChannel('shop.example.com/battery');\n"
        "  static const _events = EventChannel('shop.example.com/charging');\n"
        "  @override\n"
        "  Widget build(BuildContext context) {\n"
        "    _events.receiveBroadcastStream().listen((_) {});\n"
        "    final settings = rootBundle.loadString('assets/config.json');\n"
        "    return Image.asset('assets/images/logo.png');\n"
        "  }\n"
        "}\n"
    ),
    "lib/features/cart/cart_page.dart": (
        "import 'package:flutter/material.dart';\n"
        "import 'cart_state.dart';\n\n"
        "class CartPage extends StatelessWidget {\n  const CartPage({super.key});\n}\n"
    ),
    "lib/features/cart/cart_state.dart": (
        "import 'package:freezed_annotation/freezed_annotation.dart';\n\n"
        "part 'cart_state.freezed.dart';\n"
        "part 'cart_state.g.dart';\n\n"
        "class CartState {}\n"
    ),
    "lib/features/cart/cart_state.freezed.dart": "part of 'cart_state.dart';\n\nmixin _$CartState {}\n",
    "lib/features/cart/cart_state.g.dart": "part of 'cart_state.dart';\n\nMap<String, dynamic> _$toJson() => {};\n",
    "lib/firebase_options.dart": (
        "class DefaultFirebaseOptions {\n"
        "  static const FirebaseOptions android = FirebaseOptions(\n"
        "    apiKey: 'AIza-fake',\n"
        "    projectId: 'shop-prod-1234',\n"
        "  );\n"
        "}\n"
    ),
    "test/widget_test.dart": "import 'package:shop_app/app.dart';\n\nvoid main() {\n  testWidgets('x', (t) async {});\n}\n",
    "integration_test/app_test.dart": "void main() {}\n",
    "tool/gen_icons.dart": "import 'dart:io';\n\nvoid main(List<String> args) {\n  print(Platform.environment['ICON_DIR']);\n}\n",
    "assets/images/logo.png": "png",
    "assets/images/banner.png": "png",
    "assets/images/2.0x/logo.png": "png",
    "assets/config.json": "{}\n",
    "assets/fonts/Inter-Regular.ttf": "ttf",
    "assets/fonts/Inter-Bold.ttf": "ttf",
    "android/app/build.gradle": (
        "android {\n"
        '    flavorDimensions "env"\n'
        "    productFlavors {\n"
        "        dev {\n"
        '            dimension "env"\n'
        "        }\n"
        "        prod {\n"
        '            dimension "env"\n'
        "        }\n"
        "    }\n"
        "    buildTypes {\n"
        "        release {\n"
        "        }\n"
        "    }\n"
        "}\n"
    ),
    "android/app/src/main/kotlin/com/example/shop/MainActivity.kt": (
        "package com.example.shop\n\n"
        "import io.flutter.embedding.android.FlutterActivity\n"
        "import io.flutter.plugin.common.MethodChannel\n\n"
        "class MainActivity : FlutterActivity() {\n"
        "    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {\n"
        '        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "shop.example.com/battery").setMethodCallHandler { call, result -> }\n'
        "    }\n"
        "}\n"
    ),
    "ios/Runner/AppDelegate.swift": (
        "import Flutter\nimport UIKit\n\n"
        "@main\n@objc class AppDelegate: FlutterAppDelegate {\n"
        "  override func application(_ application: UIApplication) -> Bool {\n"
        '    let channel = FlutterMethodChannel(name: "shop.example.com/battery", binaryMessenger: controller.binaryMessenger)\n'
        '    let events = FlutterEventChannel(name: "shop.example.com/charging", binaryMessenger: controller.binaryMessenger)\n'
        "    return true\n"
        "  }\n"
        "}\n"
    ),
    "ios/Pods/Firebase/Core.swift": "import Foundation\n",
    "ios/.symlinks/plugins/battery_plugin/ios/x.swift": "import Foundation\n",
    "web/index.html": "<html></html>\n",
    "linux/flutter/ephemeral/generated.cc": "int main() {}\n",
    ".dart_tool/package_config.json": "{}\n",
    ".flutter-plugins-dependencies": "{}\n",
    "scripts/build.sh": "flutter build apk --flavor prod --dart-define=API_URL=https://api.example.com --dart-define SHOP_DEBUG=false\n",
    "packages/shop_core/pubspec.yaml": (
        "name: shop_core\nversion: 0.1.0\n\nenvironment:\n  sdk: ^3.4.0\n\n"
        "dependencies:\n  meta: ^1.11.0\n\ndev_dependencies:\n  test: ^1.25.0\n"
    ),
    "packages/shop_core/lib/shop_core.dart": "export 'src/money.dart';\nexport 'src/platform/clock.dart';\n",
    "packages/shop_core/lib/src/money.dart": "class Money {}\n",
    "packages/shop_core/lib/src/platform/clock.dart": (
        "import 'clock_stub.dart' if (dart.library.io) 'clock_io.dart' if (dart.library.js_interop) 'clock_web.dart';\n"
    ),
    "packages/shop_core/lib/src/platform/clock_stub.dart": "int now() => 0;\n",
    "packages/shop_core/lib/src/platform/clock_io.dart": "int now() => 1;\n",
    "packages/shop_core/lib/src/platform/clock_web.dart": "int now() => 2;\n",
    "packages/shop_core/test/money_test.dart": "import 'package:shop_core/src/money.dart';\n\nvoid main() {}\n",
    "packages/battery_plugin/pubspec.yaml": (
        "name: battery_plugin\nversion: 0.0.1\n\n"
        "environment:\n  sdk: ^3.4.0\n\n"
        "dependencies:\n  flutter:\n    sdk: flutter\n  battery_plugin_web: ^0.0.1\n\n"
        "flutter:\n"
        "  plugin:\n"
        "    platforms:\n"
        "      android:\n"
        "        package: com.example.battery\n"
        "        pluginClass: BatteryPlugin\n"
        "      ios:\n"
        "        pluginClass: BatteryPlugin\n"
        "      web:\n"
        "        default_package: battery_plugin_web\n"
    ),
    "packages/battery_plugin/lib/battery_plugin.dart": (
        "import 'package:flutter/services.dart';\n\n"
        "const _channel = MethodChannel('battery_plugin');\n"
    ),
    "packages/battery_plugin/android/src/main/java/com/example/battery/BatteryPlugin.java": (
        "package com.example.battery;\n\n"
        "public class BatteryPlugin implements FlutterPlugin {\n"
        "  public void onAttachedToEngine(FlutterPluginBinding binding) {\n"
        '    channel = new MethodChannel(binding.getBinaryMessenger(), "battery_plugin");\n'
        "  }\n"
        "}\n"
    ),
    "packages/battery_plugin/ios/Classes/BatteryPlugin.m": (
        "@implementation BatteryPlugin\n"
        "+ (void)registerWithRegistrar:(NSObject<FlutterPluginRegistrar>*)registrar {\n"
        '  FlutterMethodChannel* channel = [FlutterMethodChannel methodChannelWithName:@"battery_plugin" binaryMessenger:[registrar messenger]];\n'
        "}\n@end\n"
    ),
    "packages/battery_plugin/example/pubspec.yaml": (
        "name: battery_plugin_example\npublish_to: none\n\n"
        "dependencies:\n  flutter:\n    sdk: flutter\n  battery_plugin:\n    path: ../\n"
    ),
    "packages/battery_plugin/example/lib/main.dart": (
        "import 'package:flutter/material.dart';\nimport 'package:battery_plugin/battery_plugin.dart';\n\n"
        "void main() {\n  runApp(const Placeholder());\n}\n"
    ),
}

SERVER = {
    "pubspec.yaml": (
        "name: backend\n\nenvironment:\n  sdk: ^3.4.0\n\n"
        "workspace:\n  - packages/api\n  - packages/frog\n  - packages/models\n\n"
        "dev_dependencies:\n  melos: ^7.0.0\n\nmelos:\n  scripts:\n    analyze: dart analyze\n"
    ),
    "packages/api/pubspec.yaml": (
        "name: api\nresolution: workspace\n\nenvironment:\n  sdk: ^3.4.0\n\n"
        "dependencies:\n  shelf: ^1.4.0\n  shelf_router: ^1.1.0\n  models: ^0.1.0\n\n"
        "executables:\n  api:\n"
    ),
    "packages/api/bin/server.dart": (
        "import 'dart:io';\n\n"
        "import 'package:shelf/shelf.dart';\n"
        "import 'package:shelf/shelf_io.dart' as shelf_io;\n"
        "import 'package:api/router.dart';\n\n"
        "void main(List<String> args) async {\n"
        "  final port = int.parse(Platform.environment['PORT'] ?? '8080');\n"
        "  final handler = const Pipeline().addMiddleware(logRequests()).addHandler(buildRouter().call);\n"
        "  await shelf_io.serve(handler, InternetAddress.anyIPv4, port);\n"
        "}\n"
    ),
    "packages/api/lib/router.dart": (
        "import 'package:shelf_router/shelf_router.dart';\n"
        "import 'package:models/models.dart';\n\n"
        "Router buildRouter() {\n"
        "  final router = Router();\n"
        "  router.get('/health', (Request r) => Response.ok('ok'));\n"
        "  router.post('/orders/<id>', createOrder);\n"
        "  router.mount('/admin/', adminRouter().call);\n"
        "  final cached = cache.get('not-a-route');\n"
        "  return router;\n"
        "}\n"
    ),
    "packages/frog/pubspec.yaml": (
        "name: frog\nresolution: workspace\n\ndependencies:\n  dart_frog: ^1.1.0\n  models:\n    path: ../models\n"
    ),
    "packages/frog/routes/index.dart": "import 'package:dart_frog/dart_frog.dart';\n\nResponse onRequest(RequestContext context) => Response();\n",
    "packages/frog/routes/_middleware.dart": "Handler middleware(Handler handler) => handler;\n",
    "packages/frog/routes/users/[id].dart": "Response onRequest(RequestContext context, String id) => Response();\n",
    "packages/frog/routes/users/index.dart": "Response onRequest(RequestContext context) => Response();\n",
    "packages/models/pubspec.yaml": "name: models\nresolution: workspace\n",
    "packages/models/lib/models.dart": "class Order {}\n",
    "build/app.exe": "binary\n",
}

MELOS = {
    "melos.yaml": "name: toolkit\n\npackages:\n  - packages/*\n  - apps/**\n\nscripts:\n  test: dart test\n",
    "packages/a/pubspec.yaml": "name: a\ndependencies:\n  b: ^1.0.0\n  http: ^1.2.0\n",
    "packages/a/lib/a.dart": "import 'package:b/b.dart';\nimport 'package:http/http.dart';\n",
    "packages/b/pubspec.yaml": "name: b\n",
    "packages/b/lib/b.dart": "library b;\n",
}

NOT_DART = {
    "package.json": '{"name": "web", "dependencies": {"express": "^4"}}\n',
    "routes/index.js": "app.get('/x', h)\n",
    "src/MainActivity.kt": 'val c = MethodChannel(messenger, "native-only")\n',
}


def build(root: Path, tree: dict[str, str]) -> Path:
    for name, text in tree.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def survey(root: Path, tree: dict[str, str]) -> dict[str, Any]:
    return survey_source("s", build(root, tree))


def names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["path"]: u for u in result["units"] if u["kind"] == kind}


def entries(result: dict[str, Any], what: str) -> dict[str, dict[str, Any]]:
    return {e["path"]: e for e in result["entry_points"] if e["what"] == what}


def literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in result["literals"] if x["kind"] == kind}


def refs(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(r[0], r[1]) for r in result["references"]}


def test_packs_load_with_guides_and_layering() -> None:
    packs = ecosystems()
    assert packs["flutter"].requires == ["dart"]
    assert packs["dart_shelf"].requires == ["dart"]
    assert packs["dart_frog"].requires == ["dart"]
    assert packs["dart"].requires == []
    for name in ("dart", "flutter"):
        guide = packs[name].guide
        assert guide is not None
        assert len(guide.read_text(encoding="utf-8").splitlines()) <= 45
    for name in ("dart", "flutter", "dart_shelf", "dart_frog"):
        assert all(e.trigger and e.trigger_kind for e in packs[name].entries)


def test_presence_follows_the_pubspec(tmp_path: Path) -> None:
    app = survey(tmp_path / "app", APP)
    assert {"dart", "flutter"} <= names(app)
    assert not {"dart_shelf", "dart_frog"} & names(app)

    server = survey(tmp_path / "server", SERVER)
    assert {"dart", "dart_shelf", "dart_frog"} <= names(server)
    assert "flutter" not in names(server)

    # A Flutter version constraint under `environment:` is not the SDK dependency.
    plain = {
        "pubspec.yaml": 'name: plain\nenvironment:\n  sdk: ^3.4.0\n  flutter: ">=3.0.0"\n',
        "lib/plain.dart": "class A {}\n",
    }
    assert names(survey(tmp_path / "plain", plain)) >= {"dart"}
    assert "flutter" not in names(survey(tmp_path / "plain", plain))

    other = survey(tmp_path / "other", NOT_DART)
    assert not {"dart", "flutter", "dart_shelf", "dart_frog"} & names(other)
    # Channel and route rows belong to packs that are off here.
    assert not literals(other, "channel")
    # Loose .dart files without a pubspec do not switch the pack on.
    assert "dart" not in names(survey(tmp_path / "loose", {"x.dart": "void main() {}\n"}))


def test_dart_units_and_dependencies(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    apps = units(result, "dart-app")
    assert set(apps) == {".", "packages/battery_plugin/example"}
    root = apps["."]
    assert root["name"] == "shop_app"
    assert root["tech"] == ["dart", "flutter"]
    assert root["detail"]["sdks"] == ["flutter"]
    assert root["detail"]["generated_files"] == 2
    assert root["detail"]["mains"] == ["lib/main.dart", "lib/main_dev.dart", "tool/gen_icons.dart"]
    assert set(units(result, "dart-package")) == {"packages/shop_core", "packages/battery_plugin"}

    deps = {(d["unit"], d["on"]): d for d in result["dependencies"]}
    assert deps[("shop_app", "shop_core")]["kind"] == "project"  # block-style `path:`
    assert deps[("shop_app", "battery_plugin")]["kind"] == "project"  # inline `{path: ...}`
    assert deps[("battery_plugin_example", "battery_plugin")]["kind"] == "project"  # `path: ../`
    assert deps[("shop_app", "go_router")]["kind"] == "package"
    assert deps[("shop_app", "flutter")]["kind"] == "package"
    assert deps[("shop_app", "shop_core")]["path"] == "pubspec.yaml"
    assert deps[("shop_app", "shop_core")]["line"] == 15


def test_workspaces_and_melos(tmp_path: Path) -> None:
    server = survey_source("s", build(tmp_path / "server", SERVER), include=["packages/api/bin"])
    workspace = units(server, "dart-workspace")["."]
    assert workspace["name"] == "backend"
    assert workspace["detail"]["workspace"] == ["packages/api", "packages/frog", "packages/models"]
    assert workspace["detail"]["melos"] is True  # Melos 7: settings live in the pubspec
    api = units(server, "dart-app")["packages/api"]
    assert api["detail"]["executables"] == ["api"]
    assert api["detail"]["resolution"] == "workspace"
    assert set(units(server, "dart-package")) == {"packages/frog", "packages/models"}
    deps = {(d["unit"], d["on"]): d["kind"] for d in server["dependencies"]}
    # A sibling written as a version is still a project link in a workspace.
    assert deps[("api", "models")] == "project"
    assert deps[("frog", "models")] == "project"
    assert deps[("api", "shelf")] == "package"

    melos = survey(tmp_path / "melos", MELOS)
    root = units(melos, "dart-workspace")["."]
    assert (root["name"], root["manifest"]) == ("toolkit", "melos.yaml")
    assert root["detail"]["melos"] == ["packages/*", "apps/**"]
    assert {(d["unit"], d["on"]): d["kind"] for d in melos["dependencies"]} == {
        ("a", "b"): "project",
        ("a", "http"): "package",
    }
    assert ("packages/a/lib/a.dart", "packages/b/lib/b.dart") in refs(melos)


def test_dart_entries(tmp_path: Path) -> None:
    result = survey(tmp_path / "app", APP)
    # A file that calls runApp is the flutter pack's; the dart pack says nothing there.
    # (The iOS runner's AppDelegate is the swift pack's row, not Dart's.)
    assert {p for p in entries(result, "program") if p.endswith(".dart")} == set()
    script = entries(result, "script")["tool/gen_icons.dart"]
    assert (script["line"], script["trigger_kind"]) == (3, "person")
    codegen = entries(result, "codegen")["pubspec.yaml"]
    assert (codegen["name"], codegen["trigger_kind"]) == ("shop_app", "pipeline")
    # Test mains are never candidates.
    paths = {e["path"] for e in result["entry_points"]}
    assert not {p for p in paths if "test" in p}

    server = survey_source("s", build(tmp_path / "server", SERVER), include=["packages/api/bin"])
    program = entries(server, "program")["packages/api/bin/server.dart"]
    assert (program["name"], program["line"], program["trigger_kind"]) == ("server", 7, "lifecycle")


def test_dart_references(tmp_path: Path) -> None:
    found = refs(survey(tmp_path, APP))
    expected = {
        # package: through the pubspec name, own package and a path dependency
        ("lib/main.dart", "lib/app.dart"),
        ("lib/main.dart", "packages/shop_core/lib/shop_core.dart"),
        ("test/widget_test.dart", "lib/app.dart"),
        (
            "packages/battery_plugin/example/lib/main.dart",
            "packages/battery_plugin/lib/battery_plugin.dart",
        ),
        # relative
        ("lib/main.dart", "lib/firebase_options.dart"),
        ("lib/router/app_router.dart", "lib/features/cart/cart_page.dart"),
        # export
        ("packages/shop_core/lib/shop_core.dart", "packages/shop_core/lib/src/money.dart"),
        # part and part of, into and out of generated files
        ("lib/features/cart/cart_state.dart", "lib/features/cart/cart_state.g.dart"),
        ("lib/features/cart/cart_state.dart", "lib/features/cart/cart_state.freezed.dart"),
        ("lib/features/cart/cart_state.g.dart", "lib/features/cart/cart_state.dart"),
        # conditional imports: all three alternatives
        (
            "packages/shop_core/lib/src/platform/clock.dart",
            "packages/shop_core/lib/src/platform/clock_stub.dart",
        ),
        (
            "packages/shop_core/lib/src/platform/clock.dart",
            "packages/shop_core/lib/src/platform/clock_io.dart",
        ),
        (
            "packages/shop_core/lib/src/platform/clock.dart",
            "packages/shop_core/lib/src/platform/clock_web.dart",
        ),
    }
    assert expected <= found
    # `dart:` and pub.dev packages resolve to nothing.
    assert not {b for _, b in found if "flutter/material" in b or b.startswith("dart:")}


def test_generated_files_are_marked_not_ignored(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["dart-generated"]["files"] == 2
    assert languages["dart-generated"]["code"] is False
    assert languages["dart"]["code"] is True
    assert "lib/features/cart/cart_state.g.dart" in result["files"]
    assert languages["pubspec"]["role"] == "config"


def test_ignores(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    dropped = {(d["path"], d["rule"]) for d in result["ignored"]}
    assert (".dart_tool", "dart pack") in dropped
    for glob in (".flutter-plugins-dependencies", ".symlinks", "Pods", "ephemeral"):
        assert (glob, "flutter pack") in dropped
    kept = set(result["files"])
    assert not {p for p in kept if "Pods/" in p or "ephemeral/" in p or p.startswith(".dart_tool")}
    assert "ios/Runner/AppDelegate.swift" in kept


def test_dart_literals(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    assert ("ICON_DIR", "tool/gen_icons.dart") in literals(result, "env")
    defines = literals(result, "dart-define")
    assert {("API_URL", "lib/main.dart"), ("SHOP_DEBUG", "lib/main.dart")} <= defines
    # The same names, where the build passes them.
    assert {("API_URL", "scripts/build.sh"), ("SHOP_DEBUG", "scripts/build.sh")} <= defines
    roles = {(x["path"], x["role"]) for x in result["literals"] if x["kind"] == "dart-define"}
    assert roles == {("lib/main.dart", "consumer"), ("scripts/build.sh", "producer")}


def test_flutter_units(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    apps = units(result, "flutter-app")
    assert set(apps) == {".", "packages/battery_plugin/example"}
    detail = apps["."]["detail"]
    # Shell folders are facts about the one app, not apps.
    assert detail["shells"] == ["android", "ios", "web"]
    assert detail["starts"] == ["lib/main.dart", "lib/main_dev.dart"]
    assert detail["assets"] == ["assets/images/", "assets/config.json"]
    assert detail["fonts"] == ["Inter"]
    assert detail["flavors"] == ["dev", "prod"]
    assert not [
        u for u in result["units"] if u["kind"].startswith("flutter") and u["path"] in SHELL_PATHS
    ]

    plugin = units(result, "flutter-plugin")["packages/battery_plugin"]
    assert plugin["detail"]["shells"] == ["android", "ios"]
    assert plugin["detail"]["plugin"]["platforms"] == {
        "android": {"package": "com.example.battery", "pluginClass": "BatteryPlugin"},
        "ios": {"pluginClass": "BatteryPlugin"},
        "web": {
            "default_package": "battery_plugin_web"
        },  # federated: another package implements it
    }
    # A plain Dart package gets no Flutter unit.
    assert "packages/shop_core" not in {
        u["path"] for u in result["units"] if u["kind"].startswith("flutter")
    }


SHELL_PATHS = {"android", "ios", "web", "macos", "windows", "linux"}


def test_flutter_entries(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    starts = entries(result, "flutter-app")
    assert set(starts) == {
        "lib/main.dart",
        "lib/main_dev.dart",
        "packages/battery_plugin/example/lib/main.dart",
    }
    assert (starts["lib/main.dart"]["line"], starts["lib/main.dart"]["trigger_kind"]) == (
        12,
        "person",
    )

    routes = entries(result, "ui-routes")
    assert set(routes) == {"lib/router/app_router.dart", "lib/router/legacy_routes.dart"}
    assert routes["lib/router/app_router.dart"]["count"] == 3  # three GoRoutes, one line of survey
    assert routes["lib/router/app_router.dart"]["trigger_kind"] == "person"

    background = entries(result, "background-entry")["lib/main.dart"]
    assert (background["line"], background["trigger_kind"]) == (15, "event")
    listener = entries(result, "message-listener")["lib/features/home/home_page.dart"]
    assert listener["trigger_kind"] == "event"


def test_flutter_route_literals(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    assert {v for v, p in literals(result, "route") if p == "lib/router/app_router.dart"} == {
        "/",
        "/cart",
        "item/:id",
    }
    assert {v for v, p in literals(result, "route") if p == "lib/router/legacy_routes.dart"} == {
        "/legacy",
        "/about",
        "/settings",
    }


def test_channel_names_pair_across_dart_and_native(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    channels: dict[str, dict[str, str]] = {}
    for x in result["literals"]:
        if x["kind"] == "channel":
            channels.setdefault(x["value"], {})[x["path"]] = x["role"]
    kotlin = "android/app/src/main/kotlin/com/example/shop/MainActivity.kt"
    assert channels["shop.example.com/battery"] == {
        "lib/features/home/home_page.dart": "consumer",
        kotlin: "producer",
        "ios/Runner/AppDelegate.swift": "producer",
    }
    assert channels["shop.example.com/charging"] == {
        "lib/features/home/home_page.dart": "consumer",
        "ios/Runner/AppDelegate.swift": "producer",
    }
    assert channels["battery_plugin"] == {
        "packages/battery_plugin/lib/battery_plugin.dart": "consumer",
        "packages/battery_plugin/android/src/main/java/com/example/battery/BatteryPlugin.java": "producer",
        "packages/battery_plugin/ios/Classes/BatteryPlugin.m": "producer",
    }
    types = {
        (x["value"], x["detail"]["type"])
        for x in result["literals"]
        if x["kind"] == "channel" and x["path"].endswith(".dart")
    }
    assert types == {
        ("shop.example.com/battery", "Method"),
        ("shop.example.com/charging", "Event"),
        ("battery_plugin", "Method"),
    }


def test_assets_fonts_flavors_and_firebase(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    found = refs(result)
    declared = {b for a, b in found if a == "pubspec.yaml"}
    # A folder entry bundles the files directly in it (not 2.0x/ below), a file entry itself.
    assert declared == {
        "assets/images/banner.png",
        "assets/images/logo.png",
        "assets/config.json",
        "assets/fonts/Inter-Regular.ttf",
        "assets/fonts/Inter-Bold.ttf",
    }
    assert ("lib/features/home/home_page.dart", "assets/images/logo.png") in found
    assert ("lib/features/home/home_page.dart", "assets/config.json") in found

    assert literals(result, "flutter-flavor") == {
        ("dev", "android/app/build.gradle"),
        ("prod", "android/app/build.gradle"),
        ("prod", "scripts/build.sh"),
    }
    firebase = [r for r in result["runtime"] if r["name"] == "firebase"]
    assert len(firebase) == 1
    assert firebase[0]["kind"] == "external-service"
    assert firebase[0]["path"] == "lib/firebase_options.dart"
    assert firebase[0]["detail"] == {"project_id": "shop-prod-1234"}


def test_shelf_and_dart_frog(tmp_path: Path) -> None:
    result = survey_source("s", build(tmp_path, SERVER), include=["packages/api/bin"])
    routes = entries(result, "http-routes")
    assert routes["packages/api/lib/router.dart"]["count"] == 2
    assert routes["packages/api/lib/router.dart"]["trigger_kind"] == "request"
    assert (
        entries(result, "http-start")["packages/api/bin/server.dart"]["trigger_kind"] == "lifecycle"
    )
    middleware = entries(result, "http-middleware")
    assert set(middleware) == {
        "packages/api/bin/server.dart",
        "packages/frog/routes/_middleware.dart",
    }

    methods = {
        (x["value"], x["detail"].get("method"), x["role"])
        for x in result["literals"]
        if x["kind"] == "route"
    }
    assert methods == {("/health", "get", "producer"), ("/orders/<id>", "post", "producer")}
    assert literals(result, "route-prefix") == {("/admin/", "packages/api/lib/router.dart")}
    assert ("PORT", "packages/api/bin/server.dart") in literals(result, "env")

    # Dart Frog: a route is a file. One candidate per folder, middleware apart.
    assert routes["packages/frog/routes/index.dart"]["count"] == 1
    assert routes["packages/frog/routes/users/[id].dart"]["count"] == 2
    assert "packages/frog/routes/_middleware.dart" not in routes
    assert ("packages/api/lib/router.dart", "packages/models/lib/models.dart") in refs(result)
    assert ("packages/api/bin/server.dart", "packages/api/lib/router.dart") in refs(result)
    # `build` is compiler output. (In this non-git tree the fallback list drops it first.)
    assert ("dart pack, beside pubspec.yaml", "/build") in pack_ignore(["pubspec.yaml"], tmp_path)
