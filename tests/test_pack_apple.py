"""The swift, xcode, swiftui_uikit and vapor ecosystem packs, on small trees built in ``tmp_path``."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.ecosystems.xcode.detect import parse_plist
from codeatlas.explore.survey import survey_source

PLIST_HEAD = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
    '<plist version="1.0">\n<dict>\n'
)
PLIST_TAIL = "</dict>\n</plist>\n"

# A SwiftPM package: a library, a command-line tool, a plain program, tests and a local package.
PACKAGE = {
    "Package.swift": (
        "// swift-tools-version: 5.9\n"
        "import PackageDescription\n\n"
        "let package = Package(\n"
        '    name: "Toolbox",\n'
        "    products: [\n"
        '        .library(name: "ToolboxCore", targets: ["Core"]),\n'
        '        .executable(name: "toolbox", targets: ["toolbox"]),\n'
        "    ],\n"
        "    dependencies: [\n"
        '        .package(url: "https://github.com/apple/swift-argument-parser.git", from: "1.3.0"),\n'
        '        .package(path: "Vendor/Shapes"),\n'
        '        // .package(url: "https://github.com/old/gone.git", from: "1.0.0"),\n'
        "    ],\n"
        "    targets: [\n"
        '        .target(name: "Core", dependencies: [.product(name: "Shapes", package: "Shapes")]),\n'
        "        .executableTarget(\n"
        '            name: "toolbox",\n'
        "            dependencies: [\n"
        '                "Core",\n'
        '                .product(name: "ArgumentParser", package: "swift-argument-parser"),\n'
        "            ]\n"
        "        ),\n"
        '        .executableTarget(name: "daemon", dependencies: [.target(name: "Core")], path: "Daemon"),\n'
        '        .executableTarget(name: "worker", dependencies: ["Core"]),\n'
        '        .testTarget(name: "CoreTests", dependencies: ["Core"]),\n'
        "    ]\n"
        ")\n"
    ),
    "Sources/Core/Core.swift": (
        "import Foundation\nimport Shapes\n\n"
        "public struct Catalog {\n"
        '    let home = ProcessInfo.processInfo.environment["TOOLBOX_HOME"]\n'
        "}\n"
    ),
    "Sources/Core/Loader.swift": "import Foundation\n\nfinal class Loader {\n    var catalog = Catalog()\n}\n",
    "Sources/toolbox/Toolbox.swift": (
        "import ArgumentParser\nimport Core\n\n"
        "@main\n"
        "struct Toolbox: ParsableCommand {\n"
        "    func run() throws {}\n"
        "}\n"
    ),
    "Daemon/main.swift": '@testable import Core\n\nlet token = getenv("DAEMON_TOKEN")\nRunLoop.main.run()\n',
    "Sources/worker/Worker.swift": "import Core\n\n@main struct Worker {\n    static func main() {}\n}\n",
    "Tests/CoreTests/CoreTests.swift": "import XCTest\n@testable import Core\n\nfinal class CoreTests: XCTestCase {}\n",
    "Vendor/Shapes/Package.swift": (
        "// swift-tools-version:5.7\nimport PackageDescription\n"
        'let package = Package(name: "Shapes", targets: [.target(name: "Shapes")])\n'
    ),
    "Vendor/Shapes/Sources/Shapes/Square.swift": "public struct Square {}\n",
    "legacy/Bridge.m": '#import "Bridge.h"\n#import <Foundation/Foundation.h>\n\nint main(int argc, char **argv) { return 0; }\n',
    "legacy/Bridge.h": "@interface Bridge : NSObject\n@end\n",
    ".build/checkouts/swift-argument-parser/Sources/ArgumentParser/Parser.swift": "@main struct Leak {}\n",
    ".swiftpm/xcode/package.xcworkspace/contents.xcworkspacedata": "<Workspace></Workspace>\n",
    "DerivedData/Build/x.swift": "struct X {}\n",
}

PBXPROJ = """// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 77;
	objects = {

/* Begin PBXBuildFile section */
		B1 /* ShopApp.swift in Sources */ = {isa = PBXBuildFile; fileRef = F1 /* ShopApp.swift */; };
		B2 /* CartView.swift in Sources */ = {isa = PBXBuildFile; fileRef = F2 /* CartView.swift */; };
		B3 /* Main.storyboard in Resources */ = {isa = PBXBuildFile; fileRef = V1 /* Main.storyboard */; };
		B4 /* Money.swift in Sources */ = {isa = PBXBuildFile; fileRef = F4 /* Money.swift */; };
		B5 /* Gone.swift in Sources */ = {isa = PBXBuildFile; fileRef = F5 /* Gone.swift */; };
		B6 /* ShareViewController.swift in Sources */ = {isa = PBXBuildFile; fileRef = F6; };
		B7 /* ShopTests.swift in Sources */ = {isa = PBXBuildFile; fileRef = F7; };
/* End PBXBuildFile section */

/* Begin PBXFileReference section */
		F1 /* ShopApp.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ShopApp.swift; sourceTree = "<group>"; };
		F2 /* CartView.swift */ = {isa = PBXFileReference; path = Views/CartView.swift; sourceTree = "<group>"; };
		F3 /* Main.storyboard */ = {isa = PBXFileReference; name = Base; path = Base.lproj/Main.storyboard; sourceTree = "<group>"; };
		F4 /* Money.swift */ = {isa = PBXFileReference; path = ShopKit/Money.swift; sourceTree = SOURCE_ROOT; };
		F5 /* Gone.swift */ = {isa = PBXFileReference; path = Gone.swift; sourceTree = "<group>"; };
		F6 /* ShareViewController.swift */ = {isa = PBXFileReference; path = ShareViewController.swift; sourceTree = "<group>"; };
		F7 /* ShopTests.swift */ = {isa = PBXFileReference; path = "ShopTests/ShopTests.swift"; sourceTree = "<group>"; };
		F9 /* Shop.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; path = Shop.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */

/* Begin PBXFileSystemSynchronizedBuildFileExceptionSet section */
		X1 /* Exceptions for "ShopWidget" folder in "ShopWidget" target */ = {
			isa = PBXFileSystemSynchronizedBuildFileExceptionSet;
			membershipExceptions = (
				Preview.swift,
			);
			target = T4 /* ShopWidget */;
		};
/* End PBXFileSystemSynchronizedBuildFileExceptionSet section */

/* Begin PBXFileSystemSynchronizedRootGroup section */
		S1 /* ShopWidget */ = {
			isa = PBXFileSystemSynchronizedRootGroup;
			exceptions = (
				X1,
			);
			path = ShopWidget;
			sourceTree = "<group>";
		};
/* End PBXFileSystemSynchronizedRootGroup section */

/* Begin PBXGroup section */
		G0 = {
			isa = PBXGroup;
			children = (
				G1 /* Shop */,
				G2 /* ShareExtension */,
				F4 /* Money.swift */,
				F7,
				S1 /* ShopWidget */,
			);
			sourceTree = "<group>";
		};
		G1 /* Shop */ = {
			isa = PBXGroup;
			children = (
				F1 /* ShopApp.swift */,
				F2 /* CartView.swift */,
				F5,
				V1 /* Main.storyboard */,
			);
			path = Shop;
			sourceTree = "<group>";
		};
		G2 /* ShareExtension */ = {isa = PBXGroup; children = (F6, ); path = ShareExtension; sourceTree = "<group>"; };
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
		T1 /* Shop */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L1 /* Build configuration list for PBXNativeTarget "Shop" */;
			buildPhases = (
				P1 /* Sources */,
				P2 /* Resources */,
				P9 /* SwiftLint */,
			);
			dependencies = (
				D1 /* PBXTargetDependency */,
				D2 /* PBXTargetDependency */,
				D3,
			);
			name = Shop;
			packageProductDependencies = (
				K1 /* Alamofire */,
				K2 /* Shapes */,
			);
			productName = Shop;
			productReference = F9 /* Shop.app */;
			productType = "com.apple.product-type.application";
		};
		T2 /* ShopKit */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L2;
			buildPhases = (P3, );
			dependencies = ();
			name = ShopKit;
			productType = "com.apple.product-type.framework";
		};
		T3 /* ShareExtension */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L3;
			buildPhases = (P4, );
			name = ShareExtension;
			productType = "com.apple.product-type.app-extension";
		};
		T4 /* ShopWidget */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L4;
			buildPhases = ();
			fileSystemSynchronizedGroups = (
				S1 /* ShopWidget */,
			);
			name = ShopWidget;
			productType = "com.apple.product-type.app-extension";
		};
		T5 /* ShopTests */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = L5;
			buildPhases = (P5, );
			dependencies = (D4, );
			name = ShopTests;
			productType = "com.apple.product-type.bundle.unit-test";
		};
/* End PBXNativeTarget section */

/* Begin PBXAggregateTarget section */
		T6 /* Lint */ = {isa = PBXAggregateTarget; buildPhases = (); name = Lint; };
/* End PBXAggregateTarget section */

/* Begin PBXProject section */
		R0 /* Project object */ = {
			isa = PBXProject;
			buildConfigurationList = L0 /* Build configuration list for PBXProject "Shop" */;
			mainGroup = G0;
			packageReferences = (
				Q1 /* XCRemoteSwiftPackageReference "Alamofire" */,
				Q2,
			);
			targets = (
				T1 /* Shop */,
				T2 /* ShopKit */,
				T3 /* ShareExtension */,
				T4 /* ShopWidget */,
				T5 /* ShopTests */,
				T6 /* Lint */,
			);
		};
/* End PBXProject section */

		P1 /* Sources */ = {isa = PBXSourcesBuildPhase; files = (B1, B2, B5, ); };
		P2 /* Resources */ = {isa = PBXResourcesBuildPhase; files = (B3, ); };
		P3 /* Sources */ = {isa = PBXSourcesBuildPhase; files = (B4, ); };
		P4 /* Sources */ = {isa = PBXSourcesBuildPhase; files = (B6, ); };
		P5 /* Sources */ = {isa = PBXSourcesBuildPhase; files = (B7, ); };
		P9 /* SwiftLint */ = {isa = PBXShellScriptBuildPhase; name = SwiftLint; shellScript = "if which swiftlint; then\\n  swiftlint # { not a brace }\\nfi\\n"; };

		D1 /* PBXTargetDependency */ = {isa = PBXTargetDependency; target = T2 /* ShopKit */; targetProxy = Y1; };
		D2 /* PBXTargetDependency */ = {isa = PBXTargetDependency; target = T3; };
		D3 = {isa = PBXTargetDependency; target = T4; };
		D4 = {isa = PBXTargetDependency; name = Shop; targetProxy = Y2; };
		Y2 = {isa = PBXContainerItemProxy; remoteInfo = Shop; };

		V1 /* Main.storyboard */ = {isa = PBXVariantGroup; children = (F3 /* Base */, ); name = Main.storyboard; sourceTree = "<group>"; };

		C0 /* Debug */ = {isa = XCBuildConfiguration; buildSettings = {SDKROOT = iphoneos; SWIFT_VERSION = 5.0; }; name = Debug; };
		C1 /* Release */ = {isa = XCBuildConfiguration; buildSettings = {SDKROOT = iphoneos; }; name = Release; };
		C2 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = Shop/Shop.entitlements;
				INFOPLIST_FILE = Shop/Info.plist;
				PRODUCT_BUNDLE_IDENTIFIER = com.example.shop.debug;
				SWIFT_OBJC_BRIDGING_HEADER = "Shop/Shop-Bridging-Header.h";
			};
			name = Debug;
		};
		C3 /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				CODE_SIGN_ENTITLEMENTS = Shop/Shop.entitlements;
				INFOPLIST_FILE = Shop/Info.plist;
				LD_RUNPATH_SEARCH_PATHS = (
					"$(inherited)",
					"@executable_path/Frameworks",
				);
				PRODUCT_BUNDLE_IDENTIFIER = com.example.shop;
				SWIFT_OBJC_BRIDGING_HEADER = "Shop/Shop-Bridging-Header.h";
			};
			name = Release;
		};
		C4 = {isa = XCBuildConfiguration; buildSettings = {PRODUCT_BUNDLE_IDENTIFIER = com.example.shop.kit; }; name = Release; };
		C5 = {isa = XCBuildConfiguration; buildSettings = {INFOPLIST_FILE = ShareExtension/Info.plist; PRODUCT_BUNDLE_IDENTIFIER = com.example.shop.share; }; name = Release; };
		C6 = {isa = XCBuildConfiguration; buildSettings = {INFOPLIST_FILE = ShopWidget/Info.plist; PRODUCT_BUNDLE_IDENTIFIER = "com.example.shop.widget"; }; name = Release; };
		C7 = {isa = XCBuildConfiguration; buildSettings = {TEST_TARGET_NAME = Shop; }; name = Release; };

		L0 = {isa = XCConfigurationList; buildConfigurations = (C0, C1, ); };
		L1 = {isa = XCConfigurationList; buildConfigurations = (C2 /* Debug */, C3 /* Release */, ); defaultConfigurationName = Release; };
		L2 = {isa = XCConfigurationList; buildConfigurations = (C4, ); };
		L3 = {isa = XCConfigurationList; buildConfigurations = (C5, ); };
		L4 = {isa = XCConfigurationList; buildConfigurations = (C6, ); };
		L5 = {isa = XCConfigurationList; buildConfigurations = (C7, ); };

		Q1 /* XCRemoteSwiftPackageReference "Alamofire" */ = {isa = XCRemoteSwiftPackageReference; repositoryURL = "https://github.com/Alamofire/Alamofire.git"; };
		Q2 = {isa = XCLocalSwiftPackageReference; relativePath = Packages/Shapes; };
		K1 /* Alamofire */ = {isa = XCSwiftPackageProductDependency; package = Q1; productName = Alamofire; };
		K2 /* Shapes */ = {isa = XCSwiftPackageProductDependency; productName = Shapes; };
	};
	rootObject = R0 /* Project object */;
}
"""

STORYBOARD = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" initialViewController="vc-1">\n'
    "  <scenes>\n"
    '    <viewController id="vc-1" customClass="HomeViewController" customModule="Shop" sceneMemberID="viewController">\n'
    "      <connections>\n"
    '        <segue destination="vc-2" kind="show" identifier="showCart" id="sg-1"/>\n'
    "      </connections>\n"
    "    </viewController>\n"
    '    <viewControllerPlaceholder storyboardName="Checkout" id="vc-2"/>\n'
    "  </scenes>\n"
    "</document>\n"
)

APP = {
    "Shop.xcodeproj/project.pbxproj": PBXPROJ,
    "Shop.xcodeproj/project.xcworkspace/contents.xcworkspacedata": (
        '<Workspace version="1.0"><FileRef location="self:"></FileRef></Workspace>\n'
    ),
    "Shop.xcodeproj/xcuserdata/me.xcuserdatad/xcschemes/xcschememanagement.plist": PLIST_HEAD
    + PLIST_TAIL,
    "Shop.xcworkspace/contents.xcworkspacedata": (
        '<?xml version="1.0" encoding="UTF-8"?>\n<Workspace version = "1.0">\n'
        '   <FileRef location = "group:Shop.xcodeproj"></FileRef>\n'
        '   <FileRef location = "group:Pods/Pods.xcodeproj"></FileRef>\n'
        "</Workspace>\n"
    ),
    "Shop/ShopApp.swift": (
        "import SwiftUI\nimport SwiftData\nimport ShopKit\nimport Alamofire\n\n"
        "@main\n"
        "struct ShopApp: App {\n"
        "    @UIApplicationDelegateAdaptor(AppDelegate.self) var delegate\n"
        "    var body: some Scene {\n"
        "        WindowGroup {\n"
        "            CartView()\n"
        "                .onOpenURL { url in route(url) }\n"
        "        }\n"
        "        .modelContainer(for: Order.self)\n"
        '        .backgroundTask(.appRefresh("com.example.shop.refresh")) { await refresh() }\n'
        "    }\n"
        "}\n\n"
        "class AppDelegate: NSObject, UIApplicationDelegate {\n"
        "    func application(_ application: UIApplication,\n"
        "                     didReceiveRemoteNotification userInfo: [AnyHashable: Any]) async -> UIBackgroundFetchResult {\n"
        '        BGTaskScheduler.shared.register(forTaskWithIdentifier: "com.example.shop.refresh", using: nil) { _ in }\n'
        "        return .noData\n"
        "    }\n"
        "}\n\n"
        "@Model\n"
        "final class Order {\n"
        "    var total: Money\n"
        "}\n"
    ),
    "Shop/Views/CartView.swift": (
        "import SwiftUI\n\n"
        "struct CartView: View {\n"
        '    let shared = UserDefaults(suiteName: "group.com.example.shop")\n'
        '    var body: some View { Text("Cart") }\n'
        "}\n"
    ),
    "Shop/HomeViewController.swift": (
        "import UIKit\n\n"
        "final class HomeViewController: UIViewController {\n"
        "    func open() {\n"
        '        performSegue(withIdentifier: "showCart", sender: nil)\n'
        '        let next = UIStoryboard(name: "Checkout", bundle: nil)\n'
        '        let cell = UINib(nibName: "CartCell", bundle: nil)\n'
        "    }\n"
        "}\n"
    ),
    "Shop/CartCell.swift": "import UIKit\n\nclass CartCell: UITableViewCell {}\n",
    "Shop/CartCell.xib": (
        '<document type="com.apple.InterfaceBuilder3.CocoaTouch.XIB" version="3.0">\n'
        '  <tableViewCell id="c1" customClass="CartCell" customModule="Shop"/>\n</document>\n'
    ),
    "Shop/Base.lproj/Main.storyboard": STORYBOARD,
    "Shop/Checkout.storyboard": '<document type="x" version="3.0">\n</document>\n',
    "Shop/Shop-Bridging-Header.h": '#import "Legacy.h"\n',
    "Shop/Legacy.h": "@interface Legacy : NSObject\n@end\n",
    "Shop/Info.plist": (
        PLIST_HEAD
        + "  <key>CFBundleURLTypes</key>\n  <array>\n    <dict>\n      <key>CFBundleURLSchemes</key>\n"
        "      <array>\n        <string>shop</string>\n      </array>\n    </dict>\n  </array>\n"
        "  <key>UIBackgroundModes</key>\n  <array>\n    <string>fetch</string>\n    <string>remote-notification</string>\n  </array>\n"
        "  <key>BGTaskSchedulerPermittedIdentifiers</key>\n  <array>\n    <string>com.example.shop.refresh</string>\n  </array>\n"
        "  <key>UIMainStoryboardFile</key>\n  <string>Main</string>\n" + PLIST_TAIL
    ),
    "Shop/Shop.entitlements": (
        PLIST_HEAD + "  <key>aps-environment</key>\n  <string>development</string>\n"
        "  <key>com.apple.security.application-groups</key>\n  <array>\n    <string>group.com.example.shop</string>\n  </array>\n"
        "  <key>com.apple.developer.associated-domains</key>\n  <array>\n    <string>applinks:shop.example.com</string>\n  </array>\n"
        + PLIST_TAIL
    ),
    "Shop/Assets.xcassets/AppIcon.appiconset/Contents.json": "{}\n",
    "Shop/Model.xcdatamodeld/.xccurrentversion": (
        PLIST_HEAD
        + "  <key>_XCCurrentVersionName</key>\n  <string>Model 2.xcdatamodel</string>\n"
        + PLIST_TAIL
    ),
    "Shop/Model.xcdatamodeld/Model.xcdatamodel/contents": (
        '<model type="com.apple.IDECoreDataModeler.DataModel">\n'
        '    <entity name="OldItem" representedClassName="OldItem" syncable="YES"/>\n</model>\n'
    ),
    "Shop/Model.xcdatamodeld/Model 2.xcdatamodel/contents": (
        '<model type="com.apple.IDECoreDataModeler.DataModel">\n'
        '    <entity name="CartItem" representedClassName="Shop.CartItem" syncable="YES">\n'
        '        <attribute name="quantity" attributeType="Integer 32"/>\n    </entity>\n</model>\n'
    ),
    "Shop/CartItem.swift": "import CoreData\n\n@objc(CartItem)\npublic class CartItem: NSManagedObject {}\n",
    "ShopKit/Money.swift": "import Foundation\n\npublic struct Money {}\n",
    "ShareExtension/ShareViewController.swift": (
        "import UIKit\nimport ShopKit\n\nclass ShareViewController: UIViewController {}\n"
    ),
    "ShareExtension/Info.plist": (
        PLIST_HEAD + "  <key>NSExtension</key>\n  <dict>\n"
        "    <key>NSExtensionPointIdentifier</key>\n    <string>com.apple.share-services</string>\n"
        "    <key>NSExtensionPrincipalClass</key>\n    <string>$(PRODUCT_MODULE_NAME).ShareViewController</string>\n"
        "  </dict>\n" + PLIST_TAIL
    ),
    "ShopWidget/ShopWidget.swift": (
        "import WidgetKit\nimport SwiftUI\n\n"
        "@main\nstruct ShopWidgets: WidgetBundle {\n    var body: some Widget { CartWidget() }\n}\n\n"
        "struct CartWidget: Widget {\n    var body: some WidgetConfiguration { fatalError() }\n}\n"
    ),
    "ShopWidget/Preview.swift": "import SwiftUI\n",
    "ShopWidget/Info.plist": (
        PLIST_HEAD + "  <key>NSExtension</key>\n  <dict>\n"
        "    <key>NSExtensionPointIdentifier</key>\n    <string>com.apple.widgetkit-extension</string>\n"
        "  </dict>\n" + PLIST_TAIL
    ),
    "ShopTests/ShopTests.swift": "import XCTest\n@testable import Shop\n\nfinal class ShopTests: XCTestCase {}\n",
    "Podfile": (
        "platform :ios, '16.0'\n\n"
        "target 'Shop' do\n"
        "  use_frameworks!\n"
        "  pod 'Firebase/Messaging', '~> 10.0'\n"
        "  pod 'Local', :path => '../Local'\n\n"
        "  target 'ShopTests' do\n"
        "    pod 'Quick'\n"
        "  end\n"
        "end\n"
    ),
    "Cartfile": 'github "ReactiveX/RxSwift" ~> 6.0\n# github "old/gone"\n',
    "Pods/Firebase/Core.swift": "import UIKit\n@main struct Leak: App {}\n",
    "Carthage/Build/x.swift": "struct Y {}\n",
    "ShopKit.podspec": (
        "Pod::Spec.new do |s|\n  s.name = 'ShopKit'\n  s.dependency 'Alamofire', '~> 5.0'\nend\n"
    ),
}

XCODEGEN = {
    "project.yml": (
        "name: Notes\n"
        "packages:\n  Yams:\n    url: https://github.com/jpsim/Yams\n"
        "targets:\n"
        "  Notes:\n"
        "    type: application\n"
        "    platform: iOS\n"
        "    sources: [Notes]\n"
        "    settings:\n      base:\n        PRODUCT_BUNDLE_IDENTIFIER: com.example.notes\n"
        "    dependencies:\n"
        "      - target: NotesKit\n"
        "      - package: Yams\n"
        "  NotesKit:\n"
        "    type: framework\n"
        "    platform: iOS\n"
        "    sources:\n"
        "      - path: NotesKit\n"
        "  NotesTests:\n"
        "    type: bundle.unit-test\n"
        "    platform: iOS\n"
        "    sources:\n      - Tests\n"
    ),
    # Generated from project.yml: must not give a second set of units.
    "Notes.xcodeproj/project.pbxproj": (
        "// !$*UTF8*$!\n{\n\tarchiveVersion = 1;\n\tobjects = {\n"
        '\t\tT1 = {isa = PBXNativeTarget; name = Notes; productType = "com.apple.product-type.application"; };\n'
        "\t\tR0 = {isa = PBXProject; targets = (T1, ); };\n\t};\n\trootObject = R0;\n}\n"
    ),
    "Notes/NotesApp.swift": 'import SwiftUI\nimport NotesKit\n\n@main struct NotesApp: App {\n    var body: some Scene { WindowGroup { Text("x") } }\n}\n',
    "NotesKit/Note.swift": "public struct Note {}\n",
    "Tests/NoteTests.swift": "import XCTest\n@testable import NotesKit\n",
}

TUIST = {
    "Project.swift": (
        "import ProjectDescription\n\n"
        "let project = Project(\n"
        '    name: "Feed",\n'
        "    targets: [\n"
        "        .target(\n"
        '            name: "Feed",\n'
        "            destinations: .iOS,\n"
        "            product: .app,\n"
        '            bundleId: "com.example.feed",\n'
        '            sources: ["Feed/Sources/**"],\n'
        '            dependencies: [.target(name: "FeedKit"), .external(name: "Kingfisher")]\n'
        "        ),\n"
        '        .target(name: "FeedKit", destinations: .iOS, product: .staticFramework,\n'
        '                bundleId: "com.example.feedkit", sources: "FeedKit/**"),\n'
        "    ]\n"
        ")\n"
    ),
    "Feed/Sources/FeedApp.swift": "import SwiftUI\nimport FeedKit\n\n@main\nstruct FeedApp: App {\n    var body: some Scene { WindowGroup { EmptyView() } }\n}\n",
    "FeedKit/Feed.swift": "public struct FeedItem {}\n",
}

VAPOR = {
    "Package.swift": (
        "// swift-tools-version:5.9\nimport PackageDescription\n"
        "let package = Package(\n"
        '    name: "api",\n'
        '    dependencies: [.package(url: "https://github.com/vapor/vapor.git", from: "4.89.0")],\n'
        '    targets: [.executableTarget(name: "App", dependencies: [.product(name: "Vapor", package: "vapor")])]\n'
        ")\n"
    ),
    "Sources/App/entrypoint.swift": (
        "import Vapor\n\n@main\nenum Entrypoint {\n    static func main() async throws {\n"
        '        let port = Environment.get("PORT")\n    }\n}\n'
    ),
    "Sources/App/configure.swift": "import Vapor\n\npublic func configure(_ app: Application) async throws {\n    try routes(app)\n}\n",
    "Sources/App/routes.swift": (
        "import Vapor\n\n"
        "func routes(_ app: Application) throws {\n"
        '    app.get("health") { req in "ok" }\n'
        '    let todos = app.grouped("api", "todos")\n'
        '    todos.get(":id", use: show)\n'
        "    todos.post(use: create)\n"
        '    app.on(.DELETE, "sessions", ":id") { req in HTTPStatus.ok }\n'
        '    let upstream = try await req.client.get("https://example.com/x")\n'
        "}\n"
    ),
}


def write(root: Path, files: dict[str, str]) -> None:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def survey(tmp_path: Path, files: dict[str, str]) -> dict[str, Any]:
    write(tmp_path, files)
    return survey_source("s", tmp_path)


def names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def units(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {u["name"]: u for u in result["units"]}


def entries(result: dict[str, Any]) -> set[tuple[str, str, str]]:
    return {(e["what"], e["path"], e["trigger_kind"]) for e in result["entry_points"]}


def literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in _rows(result, kind)}


def _rows(result: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """Literals of a kind. Tables and collections a file defines are ``tables`` findings."""
    tables = [{**t, "value": t["name"]} for t in result.get("tables", []) if t["kind"] == kind]
    return [x for x in result["literals"] if x["kind"] == kind] + tables


def refs(result: dict[str, Any]) -> set[tuple[str, str]]:
    return {(r[0], r[1]) for r in result["references"]}


def needs(result: dict[str, Any]) -> set[tuple[str, str, str]]:
    return {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]}


def test_packs_load_with_guides() -> None:
    packs = ecosystems()
    for name in ("swift", "xcode", "swiftui_uikit", "vapor"):
        guide = packs[name].guide
        assert guide is not None, name
        assert len(guide.read_text(encoding="utf-8").splitlines()) <= 42
    assert "swift" in packs["xcode"].requires
    assert packs["vapor"].requires == ["swift"]


def test_packs_stay_off_without_their_markers(tmp_path: Path) -> None:
    result = survey(
        tmp_path,
        {
            "app.py": "print(1)\n",
            "project.yml": "name: x\nservices:\n  web: {}\n",
            "Info.plist": "not a plist\n",
            "notes/Project.swift.md": "import ProjectDescription\n",
        },
    )
    assert not names(result) & {"swift", "xcode", "swiftui_uikit", "vapor"}


def test_swift_alone_does_not_switch_on_the_app_packs(tmp_path: Path) -> None:
    result = survey(tmp_path, PACKAGE)
    assert "swift" in names(result)
    assert not names(result) & {"xcode", "swiftui_uikit", "vapor"}


def test_swiftpm_units_products_and_ignores(tmp_path: Path) -> None:
    result = survey(tmp_path, PACKAGE)
    found = units(result)
    assert {(u["kind"], u["name"], u["path"]) for u in result["units"]} == {
        ("swift-package", "Toolbox", "."),
        ("swift-library", "Core", "Sources/Core"),
        ("swift-executable", "toolbox", "Sources/toolbox"),
        ("swift-executable", "daemon", "Daemon"),
        ("swift-executable", "worker", "Sources/worker"),
        ("swift-tests", "CoreTests", "Tests/CoreTests"),
        ("swift-package", "Shapes", "Vendor/Shapes"),
        ("swift-library", "Shapes", "Vendor/Shapes/Sources/Shapes"),
    }
    detail = found["Toolbox"]["detail"]
    assert detail["swift_tools"] == "5.9"
    assert {"type": "executable", "name": "toolbox", "targets": ["toolbox"]} in detail["products"]
    assert {"type": "library", "name": "ToolboxCore", "targets": ["Core"]} in detail["products"]
    assert {d["path"] for d in result["ignored"]} >= {".build", ".swiftpm", "DerivedData"}
    assert not any(p.startswith((".build", "DerivedData", ".swiftpm")) for p in result["files"])


def test_swiftpm_dependencies(tmp_path: Path) -> None:
    found = needs(survey(tmp_path, PACKAGE))
    assert ("Toolbox", "swift-argument-parser", "package") in found
    assert ("Toolbox", "Shapes", "project") in found  # .package(path:) with a manifest here
    assert ("Core", "Shapes", "project") in found
    assert ("toolbox", "Core", "project") in found
    assert ("toolbox", "ArgumentParser", "package") in found
    assert ("daemon", "Core", "project") in found
    assert not any(on == "gone" for _, on, _ in found)  # commented out


def test_swift_entries_env_and_references(tmp_path: Path) -> None:
    result = survey(tmp_path, PACKAGE)
    assert entries(result) == {
        ("cli", "Sources/toolbox/Toolbox.swift", "person"),
        ("program", "Daemon/main.swift", "lifecycle"),
        ("program", "Sources/worker/Worker.swift", "lifecycle"),
        ("program", "legacy/Bridge.m", "lifecycle"),
    }
    assert literals(result, "env") == {
        ("TOOLBOX_HOME", "Sources/Core/Core.swift"),
        ("DAEMON_TOKEN", "Daemon/main.swift"),
    }
    found = refs(result)
    assert ("Sources/toolbox/Toolbox.swift", "Sources/Core/Core.swift") in found  # import Core
    assert ("Daemon/main.swift", "Sources/Core/Core.swift") in found  # @testable import
    assert ("Sources/Core/Core.swift", "Vendor/Shapes/Sources/Shapes/Square.swift") in found
    assert ("Sources/Core/Loader.swift", "Sources/Core/Core.swift") in found  # type name, no import
    assert ("legacy/Bridge.m", "legacy/Bridge.h") in found
    assert not any(a == "Package.swift" for a, _ in found)
    languages = {x["language"] for x in result["languages"]}
    assert {"swift", "objective-c"} <= languages


def test_old_style_plist_reader_is_tolerant() -> None:
    data = parse_plist(
        '// !$*UTF8*$!\n{ a = 1; b = (x, "y z", ); c = { d = "q\\"r"; /* note */ }; e = <0fbd 77>; }'
    )
    assert data == {"a": "1", "b": ["x", "y z"], "c": {"d": 'q"r'}, "e": ""}
    # Broken input gives what was read so far, never an exception.
    assert parse_plist("{ a = (1, 2; b = { c = ") == {"a": ["1", "2", "b", {"c": ""}]}
    assert parse_plist("") == ""
    assert parse_plist(") ; =") == ""


def test_xcode_targets_from_the_project_file(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    assert {"swift", "xcode", "swiftui_uikit"} <= names(result)
    found = {u["name"]: u for u in result["units"] if u["manifest"].endswith(".pbxproj")}
    kinds = {
        (u["kind"], u["name"], u["path"])
        for u in result["units"]
        if u["manifest"].endswith(".pbxproj")
    }
    assert kinds == {
        ("xcode-app", "Shop", "Shop"),
        ("xcode-framework", "ShopKit", "ShopKit"),
        ("xcode-app-extension", "ShareExtension", "ShareExtension"),
        ("xcode-widget-extension", "ShopWidget", "ShopWidget"),
        ("xcode-unit-tests", "ShopTests", "ShopTests"),
        ("xcode-target", "Lint", "."),
    }
    shop = found["Shop"]["detail"]
    assert shop["product_type"] == "application"
    assert shop["configurations"] == ["Debug", "Release"]
    assert shop["bundle_id"] == "com.example.shop"  # Release wins over Debug
    assert shop["sdk"] == "iphoneos"  # inherited from the project's settings
    assert shop["info_plist"] == "Shop/Info.plist"
    assert shop["entitlements"] == "Shop/Shop.entitlements"
    assert shop["bridging_header"] == "Shop/Shop-Bridging-Header.h"
    assert shop["script_phases"] == ["SwiftLint"]
    # Source membership: group paths and SOURCE_ROOT resolved, a file that is gone counted.
    assert shop["source_folders"] == {"Shop": 1, "Shop/Views": 1}
    assert (shop["sources"], shop["sources_missing"]) == (2, 1)
    assert shop["resources"] == ["Shop/Base.lproj/Main.storyboard"]  # through the variant group
    assert found["ShopKit"]["detail"]["source_folders"] == {"ShopKit": 1}
    assert found["ShareExtension"]["detail"]["extension_point"] == "com.apple.share-services"
    # A synchronised folder gives its files, minus the membership exception.
    assert found["ShopWidget"]["detail"]["sources"] == 1
    assert found["ShopTests"]["detail"]["tests_target"] == "Shop"


def test_xcode_dependencies_workspace_pods_and_ignores(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    found = needs(result)
    assert {
        ("Shop", "ShopKit", "project"),
        ("Shop", "ShareExtension", "project"),
        ("Shop", "ShopWidget", "project"),
        ("Shop", "Alamofire", "package"),
        ("Shop", "Shapes", "project"),  # a package product with no remote reference is local
        ("ShopTests", "Shop", "project"),  # through the container proxy
        ("Shop", "Firebase/Messaging", "package"),
        ("Shop", "Local", "project"),
        ("ShopTests", "Quick", "package"),
        ("ShopKit", "Alamofire", "package"),
    } <= found
    assert any(on == "ReactiveX/RxSwift" and kind == "package" for _, on, kind in found)
    assert not any(on == "old/gone" for _, on, _ in found)
    assert [u for u in result["units"] if u["kind"] == "xcode-workspace"] == [
        {
            "kind": "xcode-workspace", "name": "Shop", "path": ".",
            "manifest": "Shop.xcworkspace/contents.xcworkspacedata", "tech": ["xcode"],
            "detail": {"projects": ["Shop.xcodeproj", "Pods/Pods.xcodeproj"]}, "refines": False,
        }
    ]  # fmt: skip
    assert any(
        u["kind"] == "cocoapod" and u["manifest"] == "ShopKit.podspec" for u in result["units"]
    )
    assert {d["path"] for d in result["ignored"]} >= {
        "Pods",
        "Carthage",
        "xcuserdata",
        "*.xcassets",
    }
    assert not any(p.startswith(("Pods/", "Carthage/")) for p in result["files"])
    assert literals(result, "apple-bundle-id") >= {
        ("com.example.shop", "Shop.xcodeproj/project.pbxproj"),
        ("com.example.shop.widget", "Shop.xcodeproj/project.pbxproj"),
    }


def test_app_entry_points(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    assert entries(result) == {
        ("app", "Shop/ShopApp.swift", "person"),
        ("app-delegate", "Shop/ShopApp.swift", "lifecycle"),
        ("deep-link", "Shop/ShopApp.swift", "event"),
        ("background-task", "Shop/ShopApp.swift", "timer"),
        ("push-handler", "Shop/ShopApp.swift", "event"),
        ("main-storyboard", "Shop/Base.lproj/Main.storyboard", "lifecycle"),
        ("app-extension", "ShareExtension/ShareViewController.swift", "event"),
        ("widget", "ShopWidget/ShopWidget.swift", "event"),
    }  # no `program` for the @main App or WidgetBundle, nothing from Pods
    by_what = {e["what"]: e for e in result["entry_points"]}
    assert by_what["app"]["name"] == "ShopApp"
    assert by_what["main-storyboard"]["detail"] == "initial: HomeViewController"
    assert by_what["app-extension"]["name"] == "ShareViewController"
    assert by_what["app-extension"]["detail"] == "com.apple.share-services"
    assert by_what["widget"]["count"] == 2  # the bundle and its widget, one line


def test_app_literals_and_stores(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    assert literals(result, "uri-scheme") == {("shop", "Shop/Info.plist")}
    assert literals(result, "apple-background-mode") == {
        ("fetch", "Shop/Info.plist"),
        ("remote-notification", "Shop/Info.plist"),
    }
    assert literals(result, "job") == {
        ("com.example.shop.refresh", "Shop/Info.plist"),
        ("com.example.shop.refresh", "Shop/ShopApp.swift"),
    }
    assert literals(result, "apple-app-group") == {
        ("group.com.example.shop", "Shop/Shop.entitlements"),
        ("group.com.example.shop", "Shop/Views/CartView.swift"),
    }
    assert literals(result, "apple-associated-domain") == {
        ("applinks:shop.example.com", "Shop/Shop.entitlements")
    }
    assert literals(result, "apple-segue") == {
        ("showCart", "Shop/Base.lproj/Main.storyboard"),
        ("showCart", "Shop/HomeViewController.swift"),
    }
    # Core Data: the current model version only. SwiftData: the @Model class.
    assert literals(result, "table") == {
        ("CartItem", "Shop/Model.xcdatamodeld/Model 2.xcdatamodel/contents"),
        ("Order", "Shop/ShopApp.swift"),
    }
    runtime = {(r["kind"], r["name"]): r for r in result["runtime"]}
    assert runtime[("datastore", "coredata")]["detail"]["versions"] == 2
    assert runtime[("datastore", "swiftdata")]["detail"]["models"] == 1
    assert (
        runtime[("external-service", "apple-push-notifications")]["path"]
        == "Shop/Shop.entitlements"
    )
    line = next(x["line"] for x in result["literals"] if x["kind"] == "uri-scheme")
    assert "shop" in APP["Shop/Info.plist"].splitlines()[line - 1]


def test_app_references(tmp_path: Path) -> None:
    result = survey(tmp_path, APP)
    found = refs(result)
    assert {
        # storyboard and xib scenes to the classes behind them, and to another storyboard
        ("Shop/Base.lproj/Main.storyboard", "Shop/HomeViewController.swift"),
        ("Shop/Base.lproj/Main.storyboard", "Shop/Checkout.storyboard"),
        ("Shop/CartCell.xib", "Shop/CartCell.swift"),
        # code loading a storyboard and a nib by name
        ("Shop/HomeViewController.swift", "Shop/Checkout.storyboard"),
        ("Shop/HomeViewController.swift", "Shop/CartCell.xib"),
        # a Core Data entity to its class
        ("Shop/Model.xcdatamodeld/Model 2.xcdatamodel/contents", "Shop/CartItem.swift"),
        # `import ShopKit` and `@testable import Shop`: Xcode targets, through source membership
        ("ShareExtension/ShareViewController.swift", "ShopKit/Money.swift"),
        ("ShopTests/ShopTests.swift", "Shop/ShopApp.swift"),
        # the root view, by type name
        ("Shop/ShopApp.swift", "Shop/Views/CartView.swift"),
        # the bridging header's imports
        ("Shop/Shop-Bridging-Header.h", "Shop/Legacy.h"),
    } <= found
    roles = {x["language"]: x["role"] for x in result["languages"]}
    assert roles["storyboard"] == "scene" and roles["xib"] == "scene"
    assert roles["xcode-project"] == "config" and roles["plist"] == "config"


def test_xcodegen_manifest_replaces_the_generated_project(tmp_path: Path) -> None:
    result = survey(tmp_path, XCODEGEN)
    assert {"xcode", "swift", "swiftui_uikit"} <= names(result)
    assert {(u["kind"], u["name"], u["path"], u["manifest"]) for u in result["units"]} == {
        ("xcode-app", "Notes", "Notes", "project.yml"),
        ("xcode-framework", "NotesKit", "NotesKit", "project.yml"),
        ("xcode-unit-tests", "NotesTests", "Tests", "project.yml"),
    }
    assert units(result)["Notes"]["detail"]["bundle_id"] == "com.example.notes"
    assert units(result)["Notes"]["detail"]["platform"] == "iOS"
    assert {("Notes", "NotesKit", "project"), ("Notes", "Yams", "package")} <= needs(result)
    assert ("Notes/NotesApp.swift", "NotesKit/Note.swift") in refs(result)
    assert ("app", "Notes/NotesApp.swift", "person") in entries(result)


def test_tuist_manifest(tmp_path: Path) -> None:
    result = survey(tmp_path, TUIST)
    assert "xcode" in names(result)
    assert {(u["kind"], u["name"], u["path"]) for u in result["units"]} == {
        ("xcode-app", "Feed", "Feed/Sources"),
        ("xcode-framework", "FeedKit", "FeedKit"),
    }
    assert units(result)["FeedKit"]["detail"]["product_type"] == "framework.static"
    assert {("Feed", "FeedKit", "project"), ("Feed", "Kingfisher", "package")} <= needs(result)
    assert ("Feed/Sources/FeedApp.swift", "FeedKit/Feed.swift") in refs(result)
    assert entries(result) == {("app", "Feed/Sources/FeedApp.swift", "person")}


def test_vapor_routes(tmp_path: Path) -> None:
    result = survey(tmp_path, VAPOR)
    assert {"vapor", "swift"} <= names(result)
    assert "xcode" not in names(result)
    assert entries(result) == {
        ("program", "Sources/App/entrypoint.swift", "lifecycle"),
        ("http-app", "Sources/App/configure.swift", "lifecycle"),
        ("http-routes", "Sources/App/routes.swift", "request"),
    }
    routes = next(e for e in result["entry_points"] if e["what"] == "http-routes")
    assert routes["count"] == 4  # the outbound client call is not a route
    found = {
        (x["value"], x["detail"].get("method")) for x in result["literals"] if x["kind"] == "route"
    }
    assert found == {("/health", "GET"), ("/:id", "GET"), ("/sessions/:id", "DELETE")}
    assert literals(result, "route-prefix") == {("/api/todos", "Sources/App/routes.swift")}
    assert literals(result, "env") == {("PORT", "Sources/App/entrypoint.swift")}
    assert ("App", "Vapor", "package") in needs(result)


def test_vapor_stays_off_for_a_plain_package(tmp_path: Path) -> None:
    assert "vapor" not in names(survey(tmp_path, PACKAGE))
