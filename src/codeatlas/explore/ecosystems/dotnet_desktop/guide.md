# Field guide: .NET desktop and device apps

Covers WPF, WinUI 3, .NET MAUI, WinForms and Avalonia on .NET 6 to 9, plus .NET Framework style projects and classic Windows services. Written from knowledge of the frameworks, not checked against the current docs.

## What the files mean

- **The project file names the framework**: `UseWPF`, `UseWindowsForms`, `UseWinUI`, `UseMaui`, or an `Avalonia` package. The survey reads it into a `dotnet-desktop-app` or `dotnet-desktop-library` unit whose `detail.ui` lists the frameworks, folded into the `dotnet-project` unit of the same folder (`detail.also`): one entity.
- **A view is two files and one class.** `MainWindow.xaml` (layout, bindings) and `MainWindow.xaml.cs` (code-behind) are halves of the same partial class, joined by `x:Class`. Avalonia spells it `.axaml`. The survey gives this pair as a reference. Treat the pair as one thing.
- **`App.xaml` / `App.axaml` is the application object**: start-up, global resources and styles. Its code-behind holds `OnStartup`, `OnLaunched` or `OnFrameworkInitializationCompleted`.
- **MAUI is one project built once per platform.** `Platforms/Android`, `iOS`, `MacCatalyst`, `Windows` hold a few lines of bootstrap each. `MauiProgram.CreateMauiApp` is the real composition root. `AppShell.xaml` is the navigation map.
- **WinForms has no markup.** `Form1.Designer.cs` is generated code that builds the controls and wires events (`button1.Click += button1_Click`). The handlers are in `Form1.cs`.
- **`.resx` is strings and images, `Package.appxmanifest` is what the app declares to Windows** (identity, capabilities, URI schemes).

## Where execution starts

- WPF: `App.xaml`, then the window in `StartupUri` (a reference in the survey) or the one `OnStartup` creates.
- WinUI: `App.OnLaunched`. Avalonia: `Program.Main` -> `BuildAvaloniaApp` -> `App.OnFrameworkInitializationCompleted`.
- MAUI: platform bootstrap -> `MauiProgram.CreateMauiApp` (`maui-app`) -> `App` -> `AppShell` or the first page.
- WinForms: `Application.Run(new MainForm())` in `Program.Main`. The entry's name is the main form.
- Classic Windows service: `ServiceBase.Run(...)`, then the service manager calls `OnStart` (`os-service`).
- After start-up everything is a person acting: a click, a key, a menu. These are flows, not entry points: "the user clicks Save".

## Links, and which are invisible

- **Visible:** `x:Class` to code-behind, `StartupUri` and merged dictionaries to XAML files, a view placing another view (`<views:SettingsView />`), `x:DataType` to a view model, `xmlns` to a namespace folder, `using` between C# files.
- **Bindings are strings resolved at run time.** `{Binding SaveCommand}` finds a property named `SaveCommand` on whatever the `DataContext` is. Nothing ties the view to the view model unless `x:DataType` is set. Otherwise look for `DataContext = ` in code-behind, a `ViewModelLocator`, or a DI container.
- **Source generators write the members bindings use.** `[ObservableProperty] private string name;` makes `Name`, `[RelayCommand] void Save()` makes `SaveCommand` (CommunityToolkit.Mvvm). The name in XAML never appears in the C# source.
- **Messengers and event aggregators** (`WeakReferenceMessenger`, Prism `IEventAggregator`) connect view models by message type. Write these as `notifies` with the message as label.
- **Navigation by name:** MAUI Shell routes (`GoToAsync("details")`), Prism regions, WinUI `Frame.Navigate(typeof(Page))`. Styles and templates apply by `TargetType` or `x:Key`.
- **XAML event attributes** (`Click="OnSave"`) name a method in the code-behind of the same view.

## Story skeleton

User acts on a control -> binding or event handler -> command on the view model -> service or model -> store, file or network -> the view model changes a property -> `PropertyChanged` -> the binding redraws the view. With code-behind only (WinForms): event -> handler -> the form does the work and sets controls itself.

## Traps

- Do not make an entity per view. Group by feature (the view, its code-behind and its view model are one part) and name the few that matter.
- `.xaml` is counted as code by the `dotnet` pack. It is layout: weigh it as a view.
- Work started on the UI thread returns to it through `Dispatcher`, `DispatcherQueue` or `MainThread`. That hop is where long work and UI updates meet, and is worth a step in a flow.
- A `DispatcherTimer` or `Timer` in a view model is a second, hidden start (`schedule`).
- `*.g.cs` and `*.g.i.cs` are compiler output and are left out. Old projects also have `Settings.Designer.cs` and `Resources.Designer.cs`: generated, safe to skip.
- The pack is on where a project file names a UI framework (`UseWPF`, `UseMaui`, an Avalonia package, ...). Its unit is folded into the dotnet pack's project: `detail.also` and `detail.ui` on the `dotnet-project` unit. One entity.
