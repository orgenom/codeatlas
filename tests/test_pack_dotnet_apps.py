"""The aspnet, dotnet_desktop and efcore packs: what each finds, and that it stays off elsewhere."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.survey import survey_source


def _tree(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _packs(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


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


def _units(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    """Units by what they are and their name.

    A framework unit refines the dotnet pack's project: one unit per project, of kind
    ``dotnet-project``, with the framework kind in ``detail["also"]``. The key is that kind.
    """
    assert all(
        u["kind"] == "dotnet-project" for u in result["units"] if u["manifest"].endswith("proj")
    )
    paths = [u["path"] for u in result["units"] if u["kind"] == "dotnet-project"]
    assert len(paths) == len(set(paths)), "one unit per project folder"
    return {
        (also, u["name"]): u
        for u in result["units"]
        for also in u["detail"].get("also", [u["kind"]])
    }


#: A console tool: .NET, and none of the three stacks.
PLAIN = {
    "Tool/Tool.csproj": '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>'
                        "<OutputType>Exe</OutputType></PropertyGroup></Project>\n",
    "Tool/Program.cs": "using System;\nclass P { static void Main(string[] a) { } }\n",
    "Tool/Parser.cs": "namespace Tool;\npublic class Parser { }\n",
}  # fmt: skip


def test_a_plain_dotnet_tree_switches_none_of_them_on(tmp_path: Path) -> None:
    result = survey_source("p", _tree(tmp_path, PLAIN))
    assert "dotnet" in _packs(result)
    assert not _packs(result) & {"aspnet", "dotnet_desktop", "efcore"}
    assert [u["kind"] for u in result["units"]] == ["dotnet-project"]
    assert result["runtime"] == [] and result["literals"] == []


def test_file_names_alone_switch_nothing_on(tmp_path: Path) -> None:
    # The layouts that used to be markers: none of them is a framework without the project line.
    result = survey_source("p", _tree(tmp_path, {
        **PLAIN,
        "Tool/appsettings.json": "{}\n",
        "Tool/Properties/launchSettings.json": "{}\n",
        "Tool/Views/Home.cshtml": "<h1>x</h1>\n",
        "Tool/Theme.xaml": "<ResourceDictionary />\n",
        "Tool/MainForm.Designer.cs": "partial class MainForm { }\n",
        "Tool/ShopDbContext.cs": "class ShopDbContext { }\n",
        "Tool/Migrations/ShopModelSnapshot.cs": "class ShopModelSnapshot { }\n",
    }))  # fmt: skip
    assert not _packs(result) & {"aspnet", "dotnet_desktop", "efcore"}


def test_a_project_line_switches_its_pack_on(tmp_path: Path) -> None:
    lines = {
        "aspnet": [
            '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
            '<Project Sdk="Microsoft.NET.Sdk.Worker"></Project>',
            '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><FrameworkReference Include="Microsoft.AspNetCore.App" /></ItemGroup></Project>',
            '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.Extensions.Hosting" Version="8.0.0" /></ItemGroup></Project>',
        ],
        "dotnet_desktop": [
            '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><UseWPF>true</UseWPF></PropertyGroup></Project>',
            '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><UseWindowsForms> true </UseWindowsForms></PropertyGroup></Project>',
            '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Avalonia.Desktop" Version="11.0.0" /></ItemGroup></Project>',
            '<Project><ItemGroup><Reference Include="System.ServiceProcess" /></ItemGroup></Project>',
        ],
        "efcore": [
            '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="8.0.0" /></ItemGroup></Project>',
            '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Npgsql.EntityFrameworkCore.PostgreSQL" Version="8.0.0" /></ItemGroup></Project>',
        ],
    }
    number = 0
    for pack, projects in lines.items():
        for project in projects:
            number += 1
            root = _tree(
                tmp_path / str(number),
                {"App/App.csproj": project + "\n", "App/A.cs": "class A { }\n"},
            )
            assert _packs(survey_source("x", root)) & set(lines) == {pack}, project


def test_the_three_packs_load_with_a_guide_and_require_dotnet() -> None:
    from codeatlas.explore.ecosystems import ecosystems

    packs = ecosystems()
    for name in ("aspnet", "dotnet_desktop", "efcore"):
        assert packs[name].requires == ["dotnet"] and packs[name].guide is not None
        # On by a line in a project file, never by a file name.
        assert not packs[name].markers and not packs[name].always
        assert {rule.file for rule in packs[name].evidence} == {"*.csproj", "*.fsproj", "*.vbproj"}
        assert all(rule.trigger and rule.trigger_kind for rule in packs[name].entries)


# -- aspnet ------------------------------------------------------------------------------

WEB = {
    "src/Shop.Api/Shop.Api.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk.Web">\n<ItemGroup>\n'
        '<PackageReference Include="Swashbuckle.AspNetCore" Version="6.5.0" />\n'
        '<PackageReference Include="Grpc.AspNetCore" Version="2.60.0" />\n'
        '<Protobuf Include="Protos\\greet.proto" GrpcServices="Server" />\n'
        "</ItemGroup>\n</Project>\n"
    ),
    "src/Shop.Api/appsettings.json": '{\n  "Smtp": { "Host": "x" }\n}\n',
    "src/Shop.Api/Properties/launchSettings.json": (
        '{ "profiles": { "http": {\n  "applicationUrl": "http://localhost:5080"\n} } }\n'
    ),
    "src/Shop.Api/Program.cs": (
        "using Shop.Api.Hubs;\n"
        "var builder = WebApplication.CreateBuilder(args);\n"
        "builder.Services.AddControllers();\n"
        "builder.Services.AddHostedService<CleanupWorker>();\n"
        'var smtp = builder.Configuration["Smtp:Host"];\n'
        'var key = Environment.GetEnvironmentVariable("SHOP_API_KEY");\n'
        "var app = builder.Build();\n"
        "app.UseRouting();\n"
        "app.UseAuthentication();\n"
        "app.UseAuthorization();\n"
        "app.UseMiddleware<RequestTimingMiddleware>();\n"
        "app.MapControllers();\n"
        'app.MapHub<ChatHub>("/hubs/chat");\n'
        "app.MapGrpcService<GreeterService>();\n"
        'app.MapGet("/health", () => "ok");\n'
        'app.MapPost("/orders", (Order o) => o);\n'
        "app.Run();\n"
    ),
    "src/Shop.Api/Controllers/OrdersController.cs": (
        "namespace Shop.Api.Controllers;\n[ApiController]\n"
        '[Route("api/[controller]")]\n'
        "public class OrdersController : ControllerBase\n{\n"
        '    [HttpGet("{id}")]\n    public Order Get(int id) => null;\n'
        "    [HttpPost]\n    public Order Post(Order o) => o;\n}\n"
    ),
    "src/Shop.Api/Controllers/HomeController.cs": (
        "namespace Shop.Api.Controllers;\n"
        "public class HomeController : Controller\n{\n"
        "    public HomeController(ILogger<HomeController> log) { }\n"
        "    public IActionResult Index() => View();\n"
        "    public async Task<IActionResult> Privacy() => View();\n}\n"
    ),
    "src/Shop.Api/Hubs/ChatHub.cs": (
        "namespace Shop.Api.Hubs;\npublic class ChatHub : Hub\n{\n"
        "    public Task Send(string m) =>\n"
        '        Clients.All.SendAsync("ReceiveMessage", m);\n}\n'
    ),
    "src/Shop.Api/Services/GreeterService.cs": (
        "public class GreeterService : Greeter.GreeterBase\n{\n}\n"
    ),
    "src/Shop.Api/Protos/greet.proto": (
        'syntax = "proto3";\nservice Greeter {\n'
        "  rpc SayHello (HelloRequest) returns (HelloReply);\n}\n"
    ),
    "src/Shop.Api/Middleware/RequestTimingMiddleware.cs": (
        "public class RequestTimingMiddleware\n{\n"
        "    public async Task InvokeAsync(HttpContext context) { }\n}\n"
    ),
    "src/Shop.Api/Workers/CleanupWorker.cs": (
        "public class CleanupWorker : BackgroundService\n{\n}\n"
    ),
    "src/Shop.Api/Pages/Index.cshtml": '@page "/"\n<h1>Shop</h1>\n',
    "src/Shop.Api/Pages/Shared/_Layout.cshtml": "<html>@RenderBody()</html>\n",
    "src/Shop.Api/wwwroot/lib/jquery/jquery.js": "/* vendored */\n",
    "src/Shop.Worker/Shop.Worker.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk.Worker">\n<ItemGroup>\n'
        '<PackageReference Include="Microsoft.Extensions.Hosting.WindowsServices" />\n'
        "</ItemGroup>\n</Project>\n"
    ),
    "src/Shop.Worker/appsettings.json": "{}\n",
    "src/Shop.Worker/Program.cs": (
        "var builder = Host.CreateApplicationBuilder(args);\n"
        "builder.Services.AddWindowsService(o => { });\n"
        "builder.Build().Run();\n"
    ),
    "src/Shop.Core/Shop.Core.csproj": '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
    "src/Shop.Core/Order.cs": "namespace Shop.Core;\npublic class Order { }\n",
}  # fmt: skip


def test_aspnet_units_come_from_the_project_file(tmp_path: Path) -> None:
    result = survey_source("w", _tree(tmp_path, WEB))
    assert "aspnet" in _packs(result) and "dotnet" in _packs(result)
    assert not _packs(result) & {"dotnet_desktop", "efcore"}
    units = _units(result)
    api = units[("aspnet-app", "Shop.Api")]
    assert api["kind"] == "dotnet-project" and api["path"] == "src/Shop.Api"
    assert api["detail"]["also"] == ["aspnet-app"]
    assert api["detail"]["proof"] == "Microsoft.NET.Sdk.Web"
    assert {"aspnet", "openapi", "grpc"} <= set(api["tech"])
    worker = units[("dotnet-worker", "Shop.Worker")]
    assert "windows-service" in worker["tech"] and "aspnet" not in worker["tech"]
    # A class library is a dotnet project and nothing more.
    assert [kind for kind, name in units if name == "Shop.Core"] == ["dotnet-project"]
    assert ("Shop.Api", "src/Shop.Api/Protos/greet.proto", "grpc-server") in {
        (d["unit"], d["on"], d["kind"]) for d in result["dependencies"]
    }


def test_aspnet_entries_are_one_per_surface(tmp_path: Path) -> None:
    result = survey_source("w", _tree(tmp_path, WEB))
    entries = _entries(result)
    api = "src/Shop.Api"
    program = f"{api}/Program.cs"
    assert entries[("http-app", program)]["trigger_kind"] == "lifecycle"
    pipeline = entries[("http-pipeline", program)]
    # Routing, authentication, authorization, a middleware, controllers, a hub, a gRPC service.
    assert (pipeline["count"], pipeline["line"], pipeline["trigger_kind"]) == (7, 8, "lifecycle")
    kinds = {
        ("signalr-hub", "src/Shop.Api/Hubs/ChatHub.cs"): ("ChatHub", "request"),
        ("grpc-service", "src/Shop.Api/Services/GreeterService.cs"): ("GreeterService", "request"),
        ("pages", f"{api}/Pages/Index.cshtml"): (f"{api}/Pages/Index.cshtml", "request"),
        ("os-service", "src/Shop.Worker/Program.cs"): ("src/Shop.Worker/Program.cs", "lifecycle"),
    }  # fmt: skip
    for key, (name, trigger_kind) in kinds.items():
        assert (entries[key]["name"], entries[key]["trigger_kind"]) == (name, trigger_kind), key
    middleware = entries[("http-middleware", "src/Shop.Api/Middleware/RequestTimingMiddleware.cs")]
    assert middleware["trigger_kind"] == "request"
    # A controller routed by convention has no verb attribute. Its actions are counted, not its
    # constructor. The attribute-routed one is left to the dotnet pack, and is not said twice.
    home = entries[("http-routes", "src/Shop.Api/Controllers/HomeController.cs")]
    assert (home["name"], home["count"], home["trigger_kind"]) == ("HomeController", 2, "request")
    routed = [e for e in result["entry_points"] if e["path"].endswith("OrdersController.cs")]
    assert [(e["what"], e["count"]) for e in routed] == [("http-routes", 2)]
    # A layout has no `@page`: it is not a route.
    assert not any(e["path"].endswith("_Layout.cshtml") for e in result["entry_points"])
    # The dotnet pack's own finds are still there, once.
    whats = [e["what"] for e in result["entry_points"] if e["path"].endswith("CleanupWorker.cs")]
    assert whats == ["background-service"]


def test_aspnet_references_literals_languages_and_ignores(tmp_path: Path) -> None:
    result = survey_source("w", _tree(tmp_path, WEB))
    refs = _refs(result)
    program = "src/Shop.Api/Program.cs"
    for target in ("Hubs/ChatHub.cs", "Services/GreeterService.cs", "Workers/CleanupWorker.cs",
                   "Middleware/RequestTimingMiddleware.cs"):  # fmt: skip
        assert refs[(program, f"src/Shop.Api/{target}")] == "name", target
    assert _literals(result, "route") == {
        "/hubs/chat", "/health", "/orders", "api/[controller]", "{id}", "/",
    }  # fmt: skip
    assert _literals(result, "signalr-method") == {"ReceiveMessage"}
    # The contract's names come from the protobuf pack, once, in the shared spelling.
    assert "protobuf" in _packs(result)
    assert _literals(result, "grpc-service") == {"Greeter"}
    assert _literals(result, "grpc-method") == {"/Greeter/SayHello"}
    assert len([x for x in result["literals"] if x["kind"].startswith("grpc-")]) == 2
    assert _literals(result, "config-key") == {"Smtp:Host"}
    assert _literals(result, "env") == {"SHOP_API_KEY"}
    assert _literals(result, "aspnet-url") == {"http://localhost:5080"}
    languages = {x["language"]: x["role"] for x in result["languages"]}
    assert languages["razor"] == "markup" and languages["protobuf"] == "data"
    assert not any("wwwroot/lib" in f for f in result["files"])
    assert "aspnet pack" in {d["rule"] for d in result["ignored"]}


# -- dotnet_desktop ----------------------------------------------------------------------

DESKTOP = {
    "Notes.Wpf/Notes.Wpf.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup>\n<OutputType>WinExe</OutputType>\n'
        "<TargetFramework>net8.0-windows</TargetFramework>\n<UseWPF>true</UseWPF>\n"
        "</PropertyGroup>\n</Project>\n"
    ),
    "Notes.Wpf/App.xaml": (
        '<Application x:Class="Notes.Wpf.App" StartupUri="Views/MainWindow.xaml">\n'
        "  <Application.Resources>\n    <ResourceDictionary>\n"
        "      <ResourceDictionary.MergedDictionaries>\n"
        '        <ResourceDictionary Source="/Notes.Wpf;component/Themes/Dark.xaml" />\n'
        "      </ResourceDictionary.MergedDictionaries>\n"
        "    </ResourceDictionary>\n  </Application.Resources>\n</Application>\n"
    ),
    "Notes.Wpf/App.xaml.cs": "namespace Notes.Wpf;\npublic partial class App : Application { }\n",
    "Notes.Wpf/App.g.cs": "// generated\n",
    "Notes.Wpf/Themes/Dark.xaml": "<ResourceDictionary />\n",
    "Notes.Wpf/Views/MainWindow.xaml": (
        '<Window x:Class="Notes.Wpf.Views.MainWindow"\n'
        '        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"\n'
        '        xmlns:vm="clr-namespace:Notes.Wpf.ViewModels"\n'
        '        xmlns:views="clr-namespace:Notes.Wpf.Views">\n'
        "  <Window.DataContext>\n    <vm:MainViewModel />\n  </Window.DataContext>\n"
        '  <views:NoteList />\n  <Image Source="logo.png" />\n</Window>\n'
    ),
    "Notes.Wpf/Views/MainWindow.xaml.cs": (
        "namespace Notes.Wpf.Views;\npublic partial class MainWindow : Window { }\n"
    ),
    "Notes.Wpf/Views/NoteList.xaml": '<UserControl x:Class="Notes.Wpf.Views.NoteList" />\n',
    "Notes.Wpf/Views/NoteList.xaml.cs": (
        "namespace Notes.Wpf.Views;\npublic partial class NoteList : UserControl { }\n"
    ),
    "Notes.Wpf/Views/logo.png": "png\n",
    "Notes.Wpf/ViewModels/MainViewModel.cs": (
        "namespace Notes.Wpf.ViewModels;\npublic class MainViewModel { }\n"
    ),
    "Notes.Mobile/Notes.Mobile.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup>\n'
        "<TargetFrameworks>net8.0-android;net8.0-ios;net8.0-maccatalyst</TargetFrameworks>\n"
        "<TargetFrameworks Condition=\"$([MSBuild]::IsOSPlatform('windows'))\">"
        "$(TargetFrameworks);net8.0-windows10.0.19041.0</TargetFrameworks>\n"
        "<OutputType>Exe</OutputType>\n<UseMaui>true</UseMaui>\n</PropertyGroup>\n</Project>\n"
    ),
    "Notes.Mobile/MauiProgram.cs": (
        "public static class MauiProgram\n{\n"
        "    public static MauiApp CreateMauiApp()\n    {\n"
        "        return MauiApp.CreateBuilder().UseMauiApp<App>().Build();\n    }\n}\n"
    ),
    "Notes.Mobile/Platforms/Windows/Package.appxmanifest": (
        '<Package>\n  <uap:Extension Category="windows.protocol">\n'
        '    <uap:Protocol Name="notes" />\n  </uap:Extension>\n</Package>\n'
    ),
    "Notes.Avalonia/Notes.Avalonia.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>WinExe</OutputType>'
        '</PropertyGroup>\n<ItemGroup><PackageReference Include="Avalonia" Version="11.0.0" />'
        "</ItemGroup>\n</Project>\n"
    ),
    "Notes.Avalonia/App.axaml": '<Application x:Class="Notes.Avalonia.App" />\n',
    "Notes.Avalonia/App.axaml.cs": (
        "namespace Notes.Avalonia;\npublic partial class App : Application { }\n"
    ),
    "Notes.Avalonia/EditorView.axaml": (
        '<UserControl x:Class="Notes.Avalonia.EditorView"\n'
        '             xmlns:vm="using:Notes.Avalonia.ViewModels"\n'
        '             x:DataType="vm:EditorViewModel" />\n'
    ),
    "Notes.Avalonia/EditorView.axaml.cs": (
        "namespace Notes.Avalonia;\npublic partial class EditorView : UserControl { }\n"
    ),
    "Notes.Avalonia/ViewModels/EditorViewModel.cs": (
        "namespace Notes.Avalonia.ViewModels;\npublic class EditorViewModel { }\n"
    ),
    "Notes.Forms/Notes.Forms.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><OutputType>WinExe</OutputType>'
        "<UseWindowsForms>true</UseWindowsForms></PropertyGroup>\n</Project>\n"
    ),
    "Notes.Forms/Program.cs": (
        "static class Program\n{\n    static void Main()\n    {\n"
        "        Application.Run(new MainForm());\n    }\n}\n"
    ),
    "Notes.Forms/MainForm.cs": "public partial class MainForm : Form { }\n",
    "Notes.Forms/MainForm.Designer.cs": "partial class MainForm { }\n",
    "Notes.Controls/Notes.Controls.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n<PropertyGroup><UseWPF>true</UseWPF></PropertyGroup>\n'
        "</Project>\n"
    ),
    "Notes.Sync/Notes.Sync.csproj": (
        "<Project>\n<PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>\n"
        '<ItemGroup><Reference Include="System.ServiceProcess" /></ItemGroup>\n</Project>\n'
    ),
    "Notes.Sync/SyncService.cs": (
        "public class SyncService : ServiceBase\n{\n"
        '    public SyncService() { ServiceName = "NotesSync"; }\n}\n'
    ),
    "Notes.Sync/ProjectInstaller.cs": "public class ProjectInstaller : Installer { }\n",
}  # fmt: skip


def test_desktop_units_name_the_ui_framework(tmp_path: Path) -> None:
    result = survey_source("d", _tree(tmp_path, DESKTOP))
    assert "dotnet_desktop" in _packs(result)
    assert not _packs(result) & {"aspnet", "efcore"}
    units = _units(result)
    ui = {name: u["detail"]["ui"] for (kind, name), u in units.items() if kind != "dotnet-project"}
    assert len(result["units"]) == 6, "each project is one unit, refined by its framework"
    assert ui == {
        "Notes.Wpf": ["wpf"], "Notes.Mobile": ["maui"], "Notes.Avalonia": ["avalonia"],
        "Notes.Forms": ["winforms"], "Notes.Controls": ["wpf"], "Notes.Sync": ["windows-service"],
    }  # fmt: skip
    assert ("dotnet-desktop-library", "Notes.Controls") in units
    assert ("windows-service", "Notes.Sync") in units
    mobile = units[("dotnet-desktop-app", "Notes.Mobile")]
    assert mobile["detail"]["platforms"] == ["android", "ios", "maccatalyst", "windows"]
    assert "maui" in mobile["tech"]


def test_desktop_entries(tmp_path: Path) -> None:
    result = survey_source("d", _tree(tmp_path, DESKTOP))
    entries = _entries(result)
    expected = {
        ("desktop-app", "Notes.Avalonia/App.axaml"): ("Notes.Avalonia/App.axaml", "person"),
        ("desktop-app", "Notes.Forms/Program.cs"): ("MainForm", "person"),
        ("maui-app", "Notes.Mobile/MauiProgram.cs"): ("Notes.Mobile/MauiProgram.cs", "person"),
        ("os-service", "Notes.Sync/SyncService.cs"): ("SyncService", "lifecycle"),
    }
    for key, (name, trigger_kind) in expected.items():
        assert (entries[key]["name"], entries[key]["trigger_kind"]) == (name, trigger_kind), key
    # WPF's App.xaml is the dotnet pack's find. It is there once, not twice.
    wpf = [e for e in result["entry_points"] if e["path"] == "Notes.Wpf/App.xaml"]
    assert [e["what"] for e in wpf] == ["desktop-app"]
    # Views are not entry points.
    assert not any("/Views/" in e["path"] for e in result["entry_points"])


def test_xaml_references_resolve_to_files(tmp_path: Path) -> None:
    result = survey_source("d", _tree(tmp_path, DESKTOP))
    refs = _refs(result)
    main = "Notes.Wpf/Views/MainWindow.xaml"
    assert refs[(main, "Notes.Wpf/Views/MainWindow.xaml.cs")] == "name"  # x:Class
    assert refs[("Notes.Wpf/App.xaml", main)] == "path"  # StartupUri
    assert refs[("Notes.Wpf/App.xaml", "Notes.Wpf/Themes/Dark.xaml")] == "path"  # pack URI
    assert refs[(main, "Notes.Wpf/Views/NoteList.xaml")] == "name"  # a view placing a view
    assert refs[(main, "Notes.Wpf/ViewModels/MainViewModel.cs")] == "name"  # <vm:MainViewModel />
    assert refs[(main, "Notes.Wpf/ViewModels")] == "name"  # xmlns clr-namespace, to its folder
    editor = "Notes.Avalonia/EditorView.axaml"
    assert refs[(editor, "Notes.Avalonia/EditorView.axaml.cs")] == "name"
    assert refs[(editor, "Notes.Avalonia/ViewModels/EditorViewModel.cs")] == "name"  # x:DataType
    # An image is an asset, and `App` is declared twice: neither becomes a reference.
    assert not any(target.endswith("logo.png") for _, target in refs)
    assert ("Notes.Mobile/MauiProgram.cs", "Notes.Wpf/App.xaml.cs") not in refs


def test_desktop_literals_languages_and_ignores(tmp_path: Path) -> None:
    result = survey_source("d", _tree(tmp_path, DESKTOP))
    assert _literals(result, "uri-scheme") == {"notes"}
    assert _literals(result, "dotnet-windows-service") == {"NotesSync"}
    # Generated by the XAML compiler: listed (so it resolves), out of the code totals.
    generated = {x["language"]: x for x in result["languages"]}["csharp-generated"]
    assert generated["role"] == "generated" and generated["code"] is False
    assert "Notes.Wpf/App.g.cs" not in [x["path"] for x in result["largest_files"]]
    # The designer half of a form is generated and kept: it holds the event wiring.
    assert "Notes.Forms/MainForm.Designer.cs" in result["files"]
    assert "Notes.Avalonia/App.axaml" in result["files"]
    languages = {x["language"]: x["role"] for x in result["languages"]}
    assert languages["appx-manifest"] == "config"
    assert languages["xaml"] == "markup"


def test_winforms_alone_switches_the_desktop_pack_on(tmp_path: Path) -> None:
    forms = {k: v for k, v in DESKTOP.items() if k.startswith("Notes.Forms/")}
    result = survey_source("f", _tree(tmp_path, forms))
    assert "dotnet_desktop" in _packs(result)
    assert ("dotnet-desktop-app", "Notes.Forms") in _units(result)


# -- efcore ------------------------------------------------------------------------------

DATA = {
    "Shop.Data/Shop.Data.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n<ItemGroup>\n'
        '<PackageReference Include="Npgsql.EntityFrameworkCore.PostgreSQL" Version="8.0.0" />\n'
        "</ItemGroup>\n</Project>\n"
    ),
    "Shop.Data/ShopDbContext.cs": (
        "namespace Shop.Data;\n"
        "public class ShopDbContext(DbContextOptions<ShopDbContext> options)\n"
        "    : DbContext(options)\n{\n"
        "    public DbSet<Order> Orders => Set<Order>();\n"
        "    public DbSet<Customer> Customers { get; set; }\n"
        "    protected override void OnModelCreating(ModelBuilder b)\n    {\n"
        '        b.Entity<Customer>().ToTable("customer_accounts");\n    }\n}\n'
    ),
    "Shop.Data/Entities/Order.cs": "namespace Shop.Data.Entities;\npublic class Order { }\n",
    "Shop.Data/Entities/Customer.cs": "namespace Shop.Data.Entities;\npublic class Customer { }\n",
    "Shop.Data/Configurations/OrderConfiguration.cs": (
        "public class OrderConfiguration : IEntityTypeConfiguration<Order>\n{\n}\n"
    ),
    "Shop.Data/Migrations/20240101120000_Initial.cs": (
        "public partial class Initial : Migration\n{\n}\n"
    ),
    "Shop.Data/Migrations/20240101120000_Initial.Designer.cs": (
        "[DbContext(typeof(ShopDbContext))]\npartial class Initial\n{\n}\n"
    ),
    "Shop.Data/Migrations/20240301090000_AddCustomers.cs": (
        "public partial class AddCustomers : Migration\n{\n}\n"
    ),
    "Shop.Data/Migrations/ShopDbContextModelSnapshot.cs": (
        "[DbContext(typeof(ShopDbContext))]\n"
        "partial class ShopDbContextModelSnapshot : ModelSnapshot\n{\n}\n"
    ),
    "Shop.Api/Shop.Api.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>\n',
    "Shop.Api/appsettings.json": (
        '{\n  "ConnectionStrings": {\n'
        '    "ShopDb": "Host=db;Password=hunter2",\n'
        '    "Cache": "redis:6379"\n  }\n}\n'
    ),
    "Shop.Api/Program.cs": (
        "var builder = WebApplication.CreateBuilder(args);\n"
        "builder.Services.AddDbContext<ShopDbContext>(options =>\n"
        '    options.UseNpgsql(builder.Configuration.GetConnectionString("ShopDb")));\n'
        "var app = builder.Build();\n"
        "app.Services.GetRequiredService<ShopDbContext>().Database.Migrate();\n"
        "app.Run();\n"
    ),
}  # fmt: skip


def test_efcore_describes_each_context_as_a_database(tmp_path: Path) -> None:
    result = survey_source("e", _tree(tmp_path, DATA))
    assert {"efcore", "aspnet", "dotnet"} <= _packs(result)
    assert "dotnet_desktop" not in _packs(result)
    (store,) = [r for r in result["runtime"] if r["kind"] == "datastore"]
    assert (store["name"], store["path"], store["line"]) == (
        "ShopDbContext", "Shop.Data/ShopDbContext.cs", 2,
    )  # fmt: skip
    assert store["detail"] == {
        "tables": ["Orders", "Customers"],
        "entities": ["Order", "Customer"],
        "project": "Shop.Data",
        "engine": "postgresql",
        "connection": "ShopDb",
        "migrations": "Shop.Data/Migrations",
        "migrations_project": "Shop.Data",
        "migration_count": 2,
        "proof": "efcore dbcontext",
    }
    # The project that registers the context depends on the store another project owns.
    assert ("Shop.Api", "ShopDbContext", "database") in {
        (d["unit"], d["on"], d["kind"]) for d in result["dependencies"]
    }


def test_efcore_entries_references_literals_and_ignores(tmp_path: Path) -> None:
    result = survey_source("e", _tree(tmp_path, DATA))
    entries = _entries(result)
    migrations = entries[("migration", "Shop.Data/Migrations/20240101120000_Initial.cs")]
    # One line for the folder. The snapshot and the generated designer copy are not migrations.
    assert (migrations["count"], migrations["trigger_kind"]) == (2, "pipeline")
    assert entries[("migrate-on-start", "Shop.Api/Program.cs")]["trigger_kind"] == "lifecycle"
    refs = _refs(result)
    context = "Shop.Data/ShopDbContext.cs"
    assert refs[("Shop.Api/Program.cs", context)] == "name"  # AddDbContext<T>
    assert refs[(context, "Shop.Data/Entities/Order.cs")] == "name"  # DbSet<T>
    assert refs[(context, "Shop.Data/Entities/Customer.cs")] == "name"
    assert refs[("Shop.Data/Configurations/OrderConfiguration.cs",
                 "Shop.Data/Entities/Order.cs")] == "name"  # fmt: skip
    assert refs[("Shop.Data/Migrations/ShopDbContextModelSnapshot.cs", context)] == "name"
    assert _literals(result, "table") == {"Orders", "Customers", "customer_accounts"}
    assert _literals(result, "efcore-connection") == {"ShopDb", "Cache"}
    # Names only. A connection string's value never reaches the survey.
    assert "hunter2" not in str(result["literals"]) + str(result["runtime"])
    assert not any(f.endswith(".Designer.cs") for f in result["files"])
    assert "efcore pack" in {d["rule"] for d in result["ignored"]}


def test_efcore_stays_off_without_its_package(tmp_path: Path) -> None:
    result = survey_source("w", _tree(tmp_path, WEB))
    assert "efcore" not in _packs(result)
    assert result["runtime"] == [] and not _literals(result, "table")


def test_map_methods_is_a_route(tmp_path: Path) -> None:
    # ASP.NET Core 11 documents `MapMethods` for verbs such as QUERY; it maps like MapGet.
    files = {
        "Api/Api.csproj": '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>',
        "Api/Program.cs": (
            "var app = WebApplication.CreateBuilder(args).Build();\n"
            'app.MapMethods("/search", ["QUERY"], () => "x");\n'
            "app.Run();\n"
        ),
    }
    result = survey_source("d", _tree(tmp_path, files))
    assert "/search" in _literals(result, "route")
    assert _entries(result)[("http-routes", "Api/Program.cs")]["line"] == 2
