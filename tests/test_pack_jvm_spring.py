"""The `jvm` and `spring` ecosystem packs, on small trees built in ``tmp_path``."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from codeatlas.explore.survey import survey_source


def _tree_of(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _pom(artifact: str, body: str = "", parent: str = "") -> str:
    return (
        '<?xml version="1.0"?>\n<project xmlns="http://maven.apache.org/POM/4.0.0">\n'
        f"  <modelVersion>4.0.0</modelVersion>\n{parent}"
        f"  <groupId>com.acme</groupId>\n  <artifactId>{artifact}</artifactId>\n{body}</project>\n"
    )


_BOOT_PARENT = (
    "  <parent>\n    <groupId>org.springframework.boot</groupId>\n"
    "    <artifactId>spring-boot-starter-parent</artifactId>\n    <version>3.3.0</version>\n"
    "  </parent>\n"
)
_API = "api/src/main/java/com/acme/api"
_CORE = "core/src/main/java/com/acme/core"

#: A Maven build of two modules. `api` is a Spring Boot application that uses `core`.
SHOP = {
    "pom.xml": _pom(
        "shop",
        "  <packaging>pom</packaging>\n  <modules>\n    <module>core</module>\n"
        "    <module>api</module>\n  </modules>\n"
        "  <dependencyManagement><dependencies><dependency>\n"
        "    <groupId>org.pinned</groupId><artifactId>pinned-only</artifactId>\n"
        "  </dependency></dependencies></dependencyManagement>\n",
        _BOOT_PARENT,
    ),
    "core/pom.xml": _pom("shop-core"),
    "api/pom.xml": _pom(
        "shop-api",
        "  <dependencies>\n    <dependency>\n      <groupId>com.acme</groupId>\n"
        "      <artifactId>shop-core</artifactId>\n    </dependency>\n    <dependency>\n"
        "      <groupId>org.springframework.boot</groupId>\n"
        "      <artifactId>spring-boot-starter-web</artifactId>\n    </dependency>\n"
        "  </dependencies>\n  <build><plugins><plugin>\n"
        "    <groupId>org.springframework.boot</groupId>\n"
        "    <artifactId>spring-boot-maven-plugin</artifactId>\n  </plugin></plugins></build>\n",
    ),
    f"{_CORE}/Order.java": (
        "package com.acme.core;\n\nimport jakarta.persistence.Entity;\n"
        'import jakarta.persistence.Table;\n\n@Entity\n@Table(name = "orders")\n'
        "public class Order {\n}\n"
    ),
    f"{_CORE}/OrderRepository.java": (
        "package com.acme.core;\n\n"
        "import org.springframework.data.jpa.repository.JpaRepository;\n\n"
        "public interface OrderRepository extends JpaRepository<Order, Long> {\n}\n"
    ),
    f"{_CORE}/OrderService.java": (
        "package com.acme.core;\n\nimport org.springframework.stereotype.Service;\n\n"
        "@Service\npublic class OrderService {\n    private final OrderRepository orders;\n\n"
        "    public OrderService(OrderRepository orders) {\n"
        "        this.orders = orders;\n    }\n}\n"
    ),
    f"{_CORE}/util/Money.java": (
        "package com.acme.core.util;\n\npublic record Money(long cents) {\n}\n"
        ""
    ),
    f"{_CORE}/util/Dates.java": (
        "package com.acme.core.util;\n\npublic final class Dates {\n"
        "    public static String today() {\n        return \"\";\n    }\n}\n"
    ),
    f"{_API}/ApiApplication.java": (
        "package com.acme.api;\n\nimport org.springframework.boot.SpringApplication;\n"
        "import org.springframework.boot.autoconfigure.SpringBootApplication;\n\n"
        "@SpringBootApplication\npublic class ApiApplication {\n"
        "    public static void main(String[] args) {\n"
        "        SpringApplication.run(ApiApplication.class, args);\n    }\n}\n"
    ),
    f"{_API}/OrderController.java": (
        "package com.acme.api;\n\nimport com.acme.core.OrderService;\n"
        "import com.acme.core.util.*;\n"
        "import static com.acme.core.util.Dates.today;\n"
        "import org.springframework.web.bind.annotation.*;\n\n"
        '@RestController\n@RequestMapping("/api/orders")\npublic class OrderController {\n'
        "    private final OrderService service;\n    private final OrderMapper mapper;\n\n"
        "    OrderController(OrderService service, OrderMapper mapper) {\n"
        "        this.service = service;\n        this.mapper = mapper;\n    }\n\n"
        '    @GetMapping("/{id}")\n    public Money get(@PathVariable long id) {\n'
        "        return null;\n    }\n\n"
        "    @PostMapping\n    public void create() {\n    }\n\n"
        '    @DeleteMapping(value = "/{id}")\n    public void remove() {\n    }\n}\n'
    ),
    # Never named by the controller's imports: same package, so no import is needed.
    f"{_API}/OrderMapper.java": (
        "package com.acme.api;\n\nimport org.springframework.stereotype.Component;\n\n"
        "@Component\nclass OrderMapper {\n}\n"
    ),
    f"{_API}/Unused.java": "package com.acme.api;\n\nclass Unused {\n}\n",
    f"{_API}/InventoryClient.java": (
        "package com.acme.api;\n\nimport org.springframework.cloud.openfeign.FeignClient;\n"
        "import org.springframework.web.bind.annotation.GetMapping;\n\n"
        '@FeignClient(name = "inventory", url = "${inventory.url}")\n'
        'public interface InventoryClient {\n    @GetMapping("/stock/{sku}")\n'
        "    int stock(String sku);\n}\n"
    ),
    f"{_API}/Jobs.java": (
        "package com.acme.api;\n\nimport org.springframework.scheduling.annotation.Scheduled;\n\n"
        'class Jobs {\n    @Scheduled(cron = "0 0 * * * *")\n    void hourly() {\n    }\n\n'
        "    @Scheduled(fixedRate = 5000)\n    void often() {\n    }\n}\n"
    ),
    f"{_API}/Listeners.java": (
        "package com.acme.api;\n\nclass Listeners {\n"
        '    @KafkaListener(topics = "orders.created", groupId = "api")\n'
        "    void created(String body) {\n    }\n\n"
        '    @RabbitListener(queues = {"refunds"})\n    void refund(String body) {\n    }\n\n'
        '    @JmsListener(destination = "legacy.orders")\n    void legacy(String body) {\n    }\n\n'
        "    @EventListener\n    void ready(ApplicationReadyEvent event) {\n    }\n\n"
        "    void publish() {\n"
        '        kafkaTemplate.send("orders.shipped", "x");\n'
        '        String region = System.getenv("SHOP_REGION");\n    }\n}\n'
    ),
    f"{_API}/Wiring.java": (
        "package com.acme.api;\n\nimport org.springframework.boot.CommandLineRunner;\n"
        "import org.springframework.context.annotation.Bean;\n"
        "import org.springframework.context.annotation.Configuration;\n\n"
        '@Configuration\n@Profile("cloud")\nclass Wiring {\n'
        '    @Value("${shop.currency}")\n    String currency;\n\n'
        "    @Bean\n    RestTemplate restTemplate() {\n"
        "        return new RestTemplate();\n    }\n\n"
        "    @Bean\n    Clock clock() {\n        return Clock.systemUTC();\n    }\n}\n"
    ),
    f"{_API}/Warmup.java": (
        "package com.acme.api;\n\nimport org.springframework.boot.CommandLineRunner;\n\n"
        "class Warmup implements CommandLineRunner {\n    public void run(String... args) {\n"
        '        rest.getForObject("http://pricing/rates", String.class);\n    }\n}\n'
    ),
    "api/src/main/resources/application.yml": (
        "spring:\n  application:\n    name: shop-api\n  datasource:\n"
        "    url: jdbc:postgresql://db:5432/shop\n    password: ${DB_PASSWORD}\n"
        "  kafka:\n    bootstrap-servers: ${KAFKA_BROKERS:localhost:9092}\n"
        "server:\n  port: 8080\nshop:\n  currency: EUR  # default\ninventory:\n"
        "  url: http://inventory:8080\n"
    ),
    "api/src/main/resources/application-dev.properties": (
        "# local only\nspring.data.redis.host=localhost\nshop.currency=USD\n"
    ),
    "api/src/test/java/com/acme/api/OrderControllerTest.java": (
        "package com.acme.api;\n\nimport com.acme.core.Order;\n\nclass OrderControllerTest {\n"
        "    OrderController controller;\n}\n"
    ),
    "api/target/classes/com/acme/api/Generated.java": "package com.acme.api;\nclass Generated {}\n",
    "out/production/Stale.java": "class Stale {}\n",
}  # fmt: skip

#: A Gradle build in Kotlin, with a version catalog and no Spring.
TOOLS = {
    "settings.gradle.kts": (
        'rootProject.name = "tools"\ninclude(\n    ":app",\n    ":lib:core",\n)\n'
        'includeBuild("build-logic")\n'
    ),
    "build.gradle.kts": 'plugins {\n    kotlin("jvm") version "2.0.0" apply false\n}\n',
    "gradle/libs.versions.toml": (
        '[versions]\nktor = "2.3.0"\n\n[libraries]\n'
        'ktor-client-core = { module = "io.ktor:ktor-client-core", version.ref = "ktor" }\n'
        'okio = "com.squareup.okio:okio:3.9.0"\n'
        'junit = { group = "org.junit.jupiter", name = "junit-jupiter" }\n\n'
        '[bundles]\nnet = ["ktor-client-core", "okio"]\n\n'
        '[plugins]\nshadow = { id = "com.github.johnrengelman.shadow", version = "8.1.1" }\n'
    ),
    "app/build.gradle.kts": (
        'plugins {\n    kotlin("jvm")\n    application\n    alias(libs.plugins.shadow)\n}\n\n'
        'application {\n    mainClass.set("tools.app.MainKt")\n}\n\n'
        'dependencies {\n    implementation(project(":lib:core"))\n'
        "    implementation(libs.bundles.net)\n"
        '    implementation("com.github.ajalt.clikt:clikt:4.4.0") {\n'
        '        exclude("org.jetbrains:annotations")\n    }\n'
        "    testImplementation(libs.junit)\n}\n"
    ),
    "lib/core/build.gradle": (
        "plugins {\n    id 'java-library'\n}\n\ndependencies {\n"
        "    api 'org.slf4j:slf4j-api:2.0.13'\n}\n"
    ),
    "app/src/main/kotlin/tools/app/Main.kt": (
        "package tools.app\n\nimport tools.core.Engine\nimport tools.core.render as draw\n\n"
        "fun main(args: Array<String>) {\n    Engine().run(Flags())\n    draw()\n}\n"
    ),
    "app/src/main/kotlin/tools/app/Flags.kt": (
        "package tools.app\n\ndata class Flags(val dry: Boolean = false)\n"
        ""
    ),
    # The file name is not the type name, and the folder is not the package: both are legal Kotlin.
    "lib/core/src/main/kotlin/Runtime.kt": (
        "package tools.core\n\nclass Engine {\n    fun run(flags: Any) {\n    }\n\n"
        "    fun main() {\n    }\n}\n\nfun render() {\n}\n"
    ),
    "lib/core/src/main/java/tools/core/Legacy.java": (
        "package tools.core;\n\npublic class Legacy {\n    static void main() {\n    }\n}\n"
    ),
    "lib/core/src/main/scala/tools/core/Batch.scala": (
        "package tools.core\n\nobject Batch extends App {\n}\n"
        ""
    ),
    "app/build/generated/Gen.kt": "package tools.app\nclass Gen\n",
    ".gradle/8.7/cache.properties": "x=1\n",
}  # fmt: skip


_QUARKUS = (
    "  <dependencies><dependency>\n    <groupId>io.quarkus</groupId>\n"
    "    <artifactId>quarkus-rest</artifactId>\n  </dependency></dependencies>\n"
)


def _entries(result: dict[str, Any]) -> set[tuple[str, str, str, int]]:
    return {
        (e["what"], e["path"].rsplit("/", 1)[-1], e["trigger_kind"], e["count"])
        for e in result["entry_points"]
    }


def _literals(result: dict[str, Any], kind: str) -> set[str]:
    return {x["value"] for x in _rows(result, kind)}


def _rows(result: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """Literals of a kind. Tables and collections a file defines are ``tables`` findings."""
    tables = [{**t, "value": t["name"]} for t in result.get("tables", []) if t["kind"] == kind]
    return [x for x in result["literals"] if x["kind"] == kind] + tables


def _packs(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {e["name"]: e for e in result["ecosystems"]}


def test_maven_modules_are_units_with_edges_between_them(tmp_path: Path) -> None:
    result = survey_source("shop", _tree_of(tmp_path, SHOP))
    assert _packs(result)["jvm"]["guide"]
    units = {u["name"]: u for u in result["units"]}
    assert {(u["kind"], u["path"]) for u in units.values()} == {
        ("maven-module", "."),
        ("maven-module", "core"),
        ("maven-module", "api"),
    }
    assert units["shop"]["detail"]["modules"] == ["core", "api"]
    assert units["shop"]["detail"]["packaging"] == "pom"
    assert (
        units["shop"]["detail"]["parent"] == "org.springframework.boot:spring-boot-starter-parent"
    )
    assert units["shop-api"]["detail"]["plugins"] == ["spring-boot-maven-plugin"]
    assert units["shop-api"]["tech"] == ["jvm", "maven", "java"]
    edges = {(d["unit"], d["on"], d["kind"]): d for d in result["dependencies"]}
    assert set(edges) == {
        ("shop-api", "shop-core", "project"),
        ("shop-api", "org.springframework.boot:spring-boot-starter-web", "package"),
    }, "dependencyManagement pins a version, it is not a dependency"
    assert edges[("shop-api", "shop-core", "project")]["path"] == "api/pom.xml"
    assert edges[("shop-api", "shop-core", "project")]["line"] == 7


def test_build_output_is_left_out_and_reported(tmp_path: Path) -> None:
    result = survey_source("shop", _tree_of(tmp_path, SHOP))
    assert not any(f.startswith(("api/target/", "out/")) for f in result["files"])
    dropped = {(d["rule"], d["path"]) for d in result["ignored"]}
    assert {
        ("jvm pack, beside pom.xml", "/api/target"), ("jvm pack, beside pom.xml", "/out")
    } <= dropped  # fmt: skip
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["java"]["code"] and languages["maven"]["role"] == "config"
    assert languages["properties"]["role"] == "config"


def test_a_source_package_named_like_build_output_is_kept(tmp_path: Path) -> None:
    kept = "api/src/main/java/com/acme/build/Plan.java"
    tree = {**SHOP, kept: "package com.acme.build;\npublic class Plan {}\n",
            "core/src/main/java/com/acme/target/Aim.java": "package com.acme.target;\nclass Aim {}\n"}  # fmt: skip
    files = survey_source("shop", _tree_of(tmp_path, tree))["files"]
    assert kept in files and "core/src/main/java/com/acme/target/Aim.java" in files


def test_imports_resolve_through_packages_to_files(tmp_path: Path) -> None:
    result = survey_source("shop", _tree_of(tmp_path, SHOP))
    rows = {(r[0].rsplit("/", 1)[-1], r[1].rsplit("/", 1)[-1]): r for r in result["references"]}
    # An explicit import spells out the target, across modules.
    assert rows[("OrderController.java", "OrderService.java")][3] == "path"
    assert rows[("OrderController.java", "OrderService.java")][1] == f"{_CORE}/OrderService.java"
    # A static import of a member resolves to the type that declares it.
    assert rows[("OrderController.java", "Dates.java")][3] == "path"
    # A wildcard links only the types of the package that the file names.
    assert rows[("OrderController.java", "Money.java")][3] == "name"
    # Same package, no import at all: found by name from the `package` line.
    assert rows[("OrderController.java", "OrderMapper.java")][3] == "name"
    assert rows[("OrderService.java", "OrderRepository.java")][3] == "name"
    assert rows[("OrderRepository.java", "Order.java")][3] == "name"
    # Tests under src/test reach main code of their own and of other modules.
    assert rows[("OrderControllerTest.java", "OrderController.java")][3] == "name"
    assert rows[("OrderControllerTest.java", "Order.java")][3] == "path"
    assert not any(target == "Unused.java" for _, target in rows)
    assert not any("springframework" in r[1] for r in result["references"])


def test_spring_entry_candidates_are_one_line_per_surface(tmp_path: Path) -> None:
    result = survey_source("shop", _tree_of(tmp_path, SHOP))
    assert _packs(result)["spring"]["guide"]
    assert _entries(result) == {
        ("program", "ApiApplication.java", "lifecycle", 1),
        ("spring-boot-app", "ApiApplication.java", "lifecycle", 1),
        ("http-routes", "OrderController.java", "request", 3),
        ("schedule", "Jobs.java", "timer", 2),
        ("message-listener", "Listeners.java", "event", 3),
        ("app-event-listener", "Listeners.java", "event", 1),
        ("bean-wiring", "Wiring.java", "lifecycle", 2),
        ("startup-runner", "Warmup.java", "lifecycle", 1),
    }, "the Feign client's mappings are calls going out, not routes"
    routes = next(e for e in result["entry_points"] if e["what"] == "http-routes")
    assert routes["name"] == "/api/orders" and routes["line"] == 19
    assert all(e["trigger"] for e in result["entry_points"])


def test_spring_literals_tie_code_to_what_is_outside(tmp_path: Path) -> None:
    result = survey_source("shop", _tree_of(tmp_path, SHOP))
    # The class-level prefix is joined onto each method path.
    assert _literals(result, "route") == {"/api/orders/{id}", "/api/orders"}
    assert _literals(result, "http-call") == {"/stock/{sku}", "http://pricing/rates"}
    assert _literals(result, "spring-service") == {"inventory", "shop-api"}
    assert _literals(result, "topic") == {"orders.created", "orders.shipped"}
    assert _literals(result, "queue") == {"refunds", "legacy.orders"}
    assert _literals(result, "table") == {"orders"}
    assert _literals(result, "spring-profile") == {"cloud", "dev"}
    assert _literals(result, "env") == {"SHOP_REGION", "DB_PASSWORD", "KAFKA_BROKERS"}
    # The application's own keys, from code and from both configuration files. Framework
    # keys (`spring.*`, `server.*`) are not listed.
    assert _literals(result, "config-key") == {"shop.currency", "inventory.url"}
    where = {
        x["path"].rsplit("/", 1)[-1] for x in result["literals"] if x["value"] == "shop.currency"
    }
    assert where == {"Wiring.java", "application.yml", "application-dev.properties"}


def test_configuration_proves_stores_and_brokers(tmp_path: Path) -> None:
    result = survey_source("shop", _tree_of(tmp_path, SHOP))
    runtime = {(r["kind"], r["name"]): r for r in result["runtime"]}
    assert set(runtime) == {
        ("datastore", "shop"),  # the JDBC URL: the datastore pack's row, and the only one for it
        ("datastore", "redis"),
        ("broker", "kafka"),
    }
    store = runtime[("datastore", "shop")]
    assert store["path"] == "api/src/main/resources/application.yml" and store["line"] == 5
    assert store["detail"]["engine"] == "postgresql" and store["detail"]["host"] == "db"
    assert store["detail"]["proof"] == "connection url" and store["detail"]["setting"] == "url"
    assert runtime[("datastore", "redis")]["detail"] == {
        "engine": "redis", "proof": "spring property", "key": "spring.data.redis.host",
    }  # fmt: skip
    assert runtime[("broker", "kafka")]["detail"]["key"] == "spring.kafka.bootstrap-servers"


def test_gradle_projects_catalog_and_kotlin(tmp_path: Path) -> None:
    result = survey_source("tools", _tree_of(tmp_path, TOOLS))
    packs = _packs(result)
    assert "jvm" in packs and "spring" not in packs
    units = {u["name"]: u for u in result["units"]}
    assert {(u["kind"], u["path"]) for u in units.values()} == {
        ("gradle-project", "."),
        ("gradle-project", "app"),
        ("gradle-project", "lib/core"),
    }
    assert units["tools"]["detail"]["project"] == ":"
    assert units["core"]["detail"] == {"project": ":lib:core", "plugins": ["java-library"]}
    assert units["core"]["tech"] == ["jvm", "gradle", "java", "kotlin", "scala"]
    assert units["app"]["detail"] == {
        "project": ":app",
        "plugins": ["org.jetbrains.kotlin.jvm", "com.github.johnrengelman.shadow"],
        "main_class": "tools.app.MainKt",
    }
    edges = {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]}
    assert edges == {
        ("app", "core", "project"),
        ("app", "io.ktor:ktor-client-core", "package"),  # through the catalog bundle
        ("app", "com.squareup.okio:okio", "package"),
        ("app", "com.github.ajalt.clikt:clikt", "package"),
        ("app", "org.junit.jupiter:junit-jupiter", "package"),
        ("core", "org.slf4j:slf4j-api", "package"),
    }, "an exclude() is not a dependency"
    # `fun main` at the top level and a Scala `App`. Not a method called main, in either language.
    assert _entries(result) == {
        ("program", "Main.kt", "lifecycle", 1),
        ("program", "Batch.scala", "lifecycle", 1),
    }
    rows = {(r[0], r[1]): r[3] for r in result["references"]}
    assert rows == {
        ("app/src/main/kotlin/tools/app/Main.kt", "lib/core/src/main/kotlin/Runtime.kt"): "path",
        ("app/src/main/kotlin/tools/app/Main.kt", "app/src/main/kotlin/tools/app/Flags.kt"): "name",
    }
    assert not any(f.startswith(("app/build/", ".gradle/")) for f in result["files"])
    languages = {x["language"]: x["role"] for x in result["languages"]}
    assert languages["kotlin-script"] == "config" and languages["gradle-catalog"] == "config"
    assert languages["gradle"] == "config" and languages["scala"] == "code"


def test_packs_stay_off_where_the_stack_is_absent(tmp_path: Path) -> None:
    result = survey_source("x", _tree_of(tmp_path, {
        "pyproject.toml": '[project]\nname = "x"\n',
        "x/app.py": "import os\n",
        "config/application.yml": "name: x\n",
        "build.sh": "echo hi\n",
    }))  # fmt: skip
    assert not {"jvm", "spring"} & set(_packs(result))
    assert not [d for d in result["ignored"] if d["rule"] == "jvm pack"]


def test_spring_is_off_when_no_build_file_names_it(tmp_path: Path) -> None:
    # Other JVM frameworks use `application.properties` too: the build file decides.
    result = survey_source("q", _tree_of(tmp_path, {
        "pom.xml": _pom("q", _QUARKUS),
        "src/main/resources/application.properties": "quarkus.http.port=8080\ngreeting=hi\n",
        "src/main/java/q/Hello.java": 'package q;\n\n@Path("/hello")\npublic class Hello {\n}\n',
    }))  # fmt: skip
    assert set(_packs(result)) == {"jvm"}
    assert not result["literals"] and not result["runtime"] and not result["entry_points"]
    assert [u["name"] for u in result["units"]] == ["q"]


@pytest.mark.parametrize(("build", "text"), [
    ("pom.xml", _pom("a", "", _BOOT_PARENT)),
    ("build.gradle", "plugins {\n    id 'org.springframework.boot' version '3.3.0'\n}\n"),
    ("build.gradle.kts", 'dependencies {\n    implementation("org.springframework:spring-context:6.1.0")\n}\n'),
    ("gradle/libs.versions.toml", '[libraries]\nweb = { module = "org.springframework.boot:spring-boot-starter-web" }\n'),
])  # fmt: skip
def test_spring_is_on_where_a_build_file_names_it(tmp_path: Path, build: str, text: str) -> None:
    # No application.properties, no resources folder: the dependency alone decides.
    tree = {
        build: text,
        "src/main/java/a/App.java": "package a;\n\n@SpringBootApplication\npublic class App {}\n",
    }
    assert {"spring", "jvm"} <= set(_packs(survey_source("a", _tree_of(tmp_path, tree))))


def test_kotlin_controllers_and_groovy_gradle(tmp_path: Path) -> None:
    web = "web/src/main/kotlin/svc/web"
    result = survey_source("svc", _tree_of(tmp_path, {
        "settings.gradle": "rootProject.name = 'svc'\ninclude ':web', ':domain'\n",
        "web/build.gradle": (
            "plugins {\n    id 'org.springframework.boot' version '3.3.0'\n}\n"
            "dependencies {\n    implementation project(':domain')\n}\n"
        ),
        "domain/build.gradle": "apply plugin: 'java'\n",
        f"{web}/UserApi.kt": (
            "package svc.web\n\nimport svc.domain.User\n\n"
            '@RestController\n@RequestMapping("/users")\n'
            "class UserApi(private val users: UserStore) {\n"
            "    @GetMapping\n    fun all(): List<User> = users.all()\n\n"
            '    @PostMapping(path = ["/bulk"])\n    fun bulk() {}\n\n'
            '    @KafkaListener(topics = ["\\${users.topic}"])\n    fun on(body: String) {}\n}\n\n'
            "@Component\nclass Seeder : ApplicationRunner {\n}\n"
        ),
        f"{web}/UserStore.kt": "package svc.web\n\ninterface UserStore {\n}\n",
        "domain/src/main/java/svc/domain/User.java": "package svc.domain;\n\nclass User {}\n",
        "web/src/main/resources/application.yaml": (
            "spring:\n  profiles:\n    active: dev,local\n  datasource:\n    url: ${DB_URL}\n"
            "---\nspring:\n  config:\n    activate:\n      on-profile: prod\n"
            'users:\n  topic: "users.v1"\n'
        ),
    }))  # fmt: skip
    assert {"jvm", "spring"} <= set(_packs(result))
    units = {u["name"]: u["detail"] for u in result["units"]}
    assert units == {
        "web": {"project": ":web", "plugins": ["org.springframework.boot"]},
        "domain": {"project": ":domain", "plugins": ["java"]},
    }
    assert [(d["unit"], d["on"], d["kind"]) for d in result["dependencies"]] == [
        ("web", "domain", "project")
    ]
    assert _entries(result) == {
        ("http-routes", "UserApi.kt", "request", 2),
        ("message-listener", "UserApi.kt", "event", 1),
        ("startup-runner", "UserApi.kt", "lifecycle", 1),
    }
    assert _literals(result, "route") == {"/users", "/users/bulk"}
    # A placeholder is kept as written, and its key is listed where the configuration sets it.
    assert _literals(result, "topic") == {"${users.topic}"}
    assert _literals(result, "config-key") == {"users.topic"}
    assert _literals(result, "spring-profile") == {"dev", "local", "prod"}
    assert _literals(result, "env") == {"DB_URL"}
    # The URL is a placeholder: a store is proven, which one is not.
    assert [(r["kind"], r["name"]) for r in result["runtime"]] == [("datastore", "datasource")]
    rows = {(r[0].rsplit("/", 1)[-1], r[1].rsplit("/", 1)[-1]): r[3] for r in result["references"]}
    assert rows == {("UserApi.kt", "User.java"): "path", ("UserApi.kt", "UserStore.kt"): "name"}


def test_a_pom_that_is_not_xml_is_still_a_unit(tmp_path: Path) -> None:
    result = survey_source("b", _tree_of(tmp_path, {"svc/pom.xml": "<project><artifactId>"}))
    assert [(u["kind"], u["name"], u["path"]) for u in result["units"]] == [
        ("maven-module", "svc", "svc")
    ]


def test_a_war_starts_at_the_servlets_its_web_xml_declares(tmp_path: Path) -> None:
    # Seen on swagger-api/swagger-petstore: a Jetty WAR with no `main` had no entry at all.
    web_xml = (
        "<web-app>\n"
        "  <servlet>\n"
        "    <servlet-name>api</servlet-name>\n"
        "    <servlet-class>org.glassfish.jersey.servlet.ServletContainer</servlet-class>\n"
        "  </servlet>\n"
        "</web-app>\n"
    )
    files = {"pom.xml": _pom("store"), "src/main/webapp/WEB-INF/web.xml": web_xml}
    result = survey_source("w", _tree_of(tmp_path, files))
    found = [(e["what"], e["name"], e["line"]) for e in result["entry_points"]]
    assert found == [("http-app", "org.glassfish.jersey.servlet.ServletContainer", 4)]


def test_http_service_client_paths_are_calls_out(tmp_path: Path) -> None:
    # Spring Boot 4 auto-configures `@HttpExchange` interfaces (HTTP service clients).
    client = (
        '@HttpExchange(url = "http://pricing")\n'
        "public interface PricingClient {\n"
        '    @GetExchange("/rates/{sku}")\n'
        "    Rate rate(@PathVariable String sku);\n"
        "}\n"
    )
    files = {
        "pom.xml": _pom(
            "shop", "<dependency><groupId>org.springframework.boot</groupId></dependency>"
        ),
        "src/main/java/shop/PricingClient.java": client,
    }
    result = survey_source("s", _tree_of(tmp_path, files))
    assert _literals(result, "http-call") == {"http://pricing", "/rates/{sku}"}
    assert not _literals(result, "route")
