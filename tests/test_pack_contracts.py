"""The contract packs: OpenAPI, AsyncAPI, JSON Schema, GraphQL and Protocol Buffers."""

# Inline fixtures read better on one line each (as pyproject.toml allows for test_explore.py).
# ruff: noqa: E501

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems.shared.contract_files import json_items, yaml_items
from codeatlas.explore.survey import survey_source


def _survey(root: Path, files: dict[str, str]) -> dict[str, Any]:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return survey_source("s", root)


def _packs(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _literals(result: dict[str, Any], kind: str) -> set[str]:
    return {x["value"] for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


def _deps(result: dict[str, Any]) -> set[tuple[str, str, str]]:
    return {(d["unit"], d["kind"], d["on"]) for d in result["dependencies"]}


def _units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["path"]: u for u in result["units"] if u["kind"] == kind}


def _generated(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Generated outputs by what they name: the file when it is one file, else the folder."""
    return {
        u["detail"].get("file", u["path"]): u
        for u in result["units"]
        if u["kind"] == "generated-code"
    }


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["name"]): e for e in result["entry_points"]}


CONTRACT_PACKS = {"openapi", "asyncapi", "jsonschema", "graphql", "protobuf"}

PLAIN = {
    "package.json": '{"name": "web", "scripts": {"build": "vite build"}}',
    "src/main.ts": "import { x } from './x';\n",
    "src/x.ts": "export const x = 1;\n",
    "config/app.yaml": "name: web\nservers:\n  - url: http://localhost\npaths:\n  static: ./public\n",
    "data/users.json": '{"users": [{"id": 1}]}',
    "tsconfig.json": '{"$schema": "https://json.schemastore.org/tsconfig", "compilerOptions": {}}',
}


def test_no_contract_pack_switches_on_without_a_contract(tmp_path: Path) -> None:
    result = _survey(tmp_path, PLAIN)
    assert not _packs(result) & CONTRACT_PACKS
    assert not [u for u in result["units"] if u["kind"] != "node-package"]
    assert not result["literals"]


# -- the line-based readers ---------------------------------------------------------------


def test_yaml_is_read_by_indentation_and_says_where(tmp_path: Path) -> None:
    text = (
        "# a comment\n"
        "openapi: '3.0.3'\n"
        "info:\n"
        "  title: Orders # trailing\n"
        "  description: |\n"
        "    paths: not a key\n"
        "    more: text\n"
        "servers:\n"
        "- url: https://a.example\n"
        "  description: one\n"
        "- url: https://b.example\n"
        "paths:\n"
        '  "/orders/{id}":\n'
        "    get:\n"
        "      tags: [orders, read]\n"
        "      operationId: getOrder\n"
        "tags:\n"
        "  - orders\n"
    )
    lines = list[str](text.splitlines())
    items = {i.path: (i.value, i.line) for i in yaml_items(lines)}
    assert items[("openapi",)] == ("3.0.3", 2)
    assert items[("info", "title")] == ("Orders", 4)
    assert ("info", "description", "paths") not in items and ("paths",) in items
    urls = [i.value for i in yaml_items(lines) if i.path == ("servers", "-", "url")]
    assert urls == ["https://a.example", "https://b.example"]
    assert items[("paths", "/orders/{id}", "get", "operationId")] == ("getOrder", 16)
    assert items[("tags", "-")] == ("orders", 18)
    # Flow style is kept as text, not understood: a known limit of the reader.
    assert items[("paths", "/orders/{id}", "get", "tags")][0] == "[orders, read]"


def test_json_items_carry_the_line_of_each_key() -> None:
    text = '{\n  "paths": {\n    "/a": {\n      "get": {"operationId": "a"}\n    },\n    "/b": {}\n  }\n}'
    items = {i.path: (i.value, i.line) for i in json_items(text)}
    assert items[("paths", "/a", "get", "operationId")] == ("a", 4)
    assert items[("paths", "/b")] == (None, 6)
    assert json_items("{ not json") == []


# -- OpenAPI ------------------------------------------------------------------------------

OPENAPI = {
    "api/openapi.yaml": (
        "openapi: 3.0.3\n"
        "info:\n"
        "  title: Orders API\n"
        "  version: 1.4.0\n"
        "servers:\n"
        "  - url: https://orders.example.com/v1\n"
        "paths:\n"
        "  /orders:\n"
        "    get:\n"
        "      operationId: listOrders\n"
        "      responses:\n"
        "        '200':\n"
        "          description: ok\n"
        "    post:\n"
        "      operationId: createOrder\n"
        "      requestBody:\n"
        "        content:\n"
        "          application/json:\n"
        "            schema:\n"
        "              $ref: './schemas/order.yaml#/Order'\n"
        "  /orders/{id}:\n"
        "    parameters:\n"
        "      - name: id\n"
        "        in: path\n"
        "    get:\n"
        "      operationId: getOrder\n"
        "components:\n"
        "  schemas:\n"
        "    Local:\n"
        "      $ref: '#/components/schemas/Other'\n"
    ),
    "api/schemas/order.yaml": "Order:\n  type: object\n",
    # Named like nothing in particular: found by its content, once the pack is on.
    "legacy/billing.json": (
        '{\n  "swagger": "2.0",\n  "info": {"title": "Billing", "version": "2"},\n'
        '  "host": "billing.internal",\n  "basePath": "/api",\n  "x-generator": "NSwag v13.20",\n'
        '  "paths": {\n    "/invoices": {\n      "get": {"operationId": "Invoices_List"}\n    }\n  }\n}\n'
    ),
    # A file that merely mentions the word is not a document.
    "docs/notes.yaml": "topics:\n  openapi: 3 things to know\n",
    "web/package.json": (
        '{\n  "name": "web",\n  "scripts": {\n'
        '    "gen:types": "openapi-typescript ../api/openapi.yaml -o src/api/schema.d.ts",\n'
        '    "gen:remote": "openapi-generator-cli generate -i https://partner.example.com/openapi.json -g typescript-fetch -o src/partner"\n'
        "  }\n}\n"
    ),
    "web/orval.config.ts": (
        "import { defineConfig } from 'orval';\n"
        "export default defineConfig({\n"
        "  orders: {\n"
        "    input: { target: '../api/openapi.yaml' },\n"
        "    output: { target: './src/api/orders.ts', schemas: './src/api/model', client: 'react-query' },\n"
        "  },\n"
        "});\n"
    ),
    "web/src/api/model/order.ts": "/**\n * Generated by orval v6.31.0\n * Do not edit manually.\n */\nexport interface Order { id: string }\n",
    "web/src/app.ts": "export const app = 1;\n",
    "clients/python/.openapi-generator/VERSION": "7.4.0\n",
    "clients/python/orders_client/api.py": "# coding: utf-8\nclass OrdersApi: ...\n",
    "tools/models/pyproject.toml": (
        '[project]\nname = "models"\nversion = "0"\n\n'
        '[tool.datamodel-codegen]\ninput = "../../api/openapi.yaml"\noutput = "models.py"\n'
    ),
    "svc/Billing.Client/Billing.Client.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n'
        '    <OpenApiReference Include="..\\..\\legacy\\billing.json" />\n'
        "  </ItemGroup>\n</Project>\n"
    ),
    # The words appear far below the header: only the top of a file is a generator's mark.
    "handwritten/hooks.ts": "export const a = 1;\n" * 40 + "// not Generated by orval\n",
}  # fmt: skip


def test_openapi_documents_are_found_by_content(tmp_path: Path) -> None:
    result = _survey(tmp_path, OPENAPI)
    assert {"openapi", "jsonschema"} <= _packs(result)
    docs = _units(result, "openapi-document")
    assert set(docs) == {"api", "legacy"}, "docs/notes.yaml only mentions the word"
    assert docs["api"]["name"] == "Orders API" and docs["api"]["manifest"] == "api/openapi.yaml"
    assert docs["api"]["detail"] == {"spec": "openapi 3.0.3", "operations": 3, "version": "1.4.0"}
    assert docs["legacy"]["detail"]["spec"] == "swagger 2.0"
    assert docs["legacy"]["detail"]["written_by"] == "NSwag v13.20"
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["openapi"]["role"] == "data" and not languages["openapi"]["code"]


def test_openapi_publishes_routes_operation_ids_and_servers(tmp_path: Path) -> None:
    result = _survey(tmp_path, OPENAPI)
    # `parameters` under a path is not an operation, and a path is listed once, not per method.
    assert _literals(result, "route") == {"/orders", "/orders/{id}", "/invoices"}
    assert _literals(result, "operation-id") == {
        "listOrders", "createOrder", "getOrder", "Invoices_List",
    }  # fmt: skip
    assert _literals(result, "openapi-server") == {
        "https://orders.example.com/v1", "billing.internal/api",
    }  # fmt: skip
    where = {(x["value"], x["path"], x["line"]) for x in result["literals"]}
    assert ("getOrder", "api/openapi.yaml", 26) in where
    assert ("Invoices_List", "legacy/billing.json", 9) in where
    entries = _entries(result)
    orders = entries[("api-operations", "Orders API")]
    assert (orders["count"], orders["trigger_kind"], orders["path"], orders["line"]) == (
        3, "request", "api/openapi.yaml", 8,
    )  # fmt: skip
    assert entries[("api-operations", "Billing")]["count"] == 1


def test_openapi_says_who_generates_code_from_the_contract(tmp_path: Path) -> None:
    result = _survey(tmp_path, OPENAPI)
    deps = _deps(result)
    assert ("web", "codegen:orval", "api/openapi.yaml") in deps
    assert ("web", "codegen:openapi-typescript", "api/openapi.yaml") in deps
    assert ("tools/models", "codegen:datamodel-codegen", "api/openapi.yaml") in deps
    assert ("svc/Billing.Client", "codegen:openapi-reference", "legacy/billing.json") in deps
    # A contract that lives in another codebase stays as written: that is the evidence.
    assert ("web", "codegen:openapi-generator", "https://partner.example.com/openapi.json") in deps
    refs = _refs(result)
    assert refs[("api/openapi.yaml", "api/schemas/order.yaml")] == "path"
    assert refs[("svc/Billing.Client/Billing.Client.csproj", "legacy/billing.json")] == "path"
    assert not any(target == "api/openapi.yaml" and origin == target for origin, target in refs)


def test_openapi_marks_generated_clients(tmp_path: Path) -> None:
    result = _survey(tmp_path, OPENAPI)
    generated = _generated(result)
    assert all(u["detail"]["generated"] for u in generated.values())
    assert generated["clients/python"]["detail"]["by"] == "openapi-generator"
    assert generated["web/src/api/model"]["detail"] == {
        "generated": True, "by": "orval", "from": ["api/openapi.yaml"],
    }  # fmt: skip
    # One generated file in a folder that may hold hand-written code names the file.
    assert generated["web/src/api/orders.ts"]["path"] == "web/src/api"
    assert generated["web/src/api/schema.d.ts"]["detail"]["by"] == "openapi-typescript"
    # Configured, not checked in: still a fact about the codebase.
    assert generated["web/src/partner"]["detail"]["absent"] is True
    assert generated["web/src/partner"]["detail"]["from"] == [
        "https://partner.example.com/openapi.json"
    ]
    assert "handwritten" not in generated and "web/src" not in generated
    # Generated clients stay in the file list: they are marked, not hidden.
    assert "clients/python/orders_client/api.py" in result["files"]


def test_openapi_is_switched_on_by_content_under_any_name(tmp_path: Path) -> None:
    result = _survey(tmp_path / "yaml", {"contracts/api.yaml": OPENAPI["api/openapi.yaml"]})
    assert "openapi" in _packs(result)
    assert [u["manifest"] for u in result["units"]] == ["contracts/api.yaml"]
    minified = '{"swagger": "2.0", "info": {"title": "T", "version": "1"}, "paths": {}}'
    assert "openapi" in _packs(_survey(tmp_path / "json", {"service.json": minified}))


def test_a_nested_or_quoted_mention_of_the_key_is_not_a_document(tmp_path: Path) -> None:
    files = {
        # A Kubernetes CRD and a tool config carry the word as a nested key.
        "deploy/crd.yaml": "kind: CustomResourceDefinition\nspec:\n  openapi: 3.0.0\n  asyncapi: 2.6.0\n",
        "docs/notes.yaml": "title: notes\nbody: we publish openapi: 3.1 documents\n",
        "data/tools.json": '{"tools": [{"openapi": "3.0.0"}, {"asyncapi": "2.0.0"}]}',
        "openapi/handler.py": "x = 1\n",
    }
    assert not _packs(_survey(tmp_path, files)) & CONTRACT_PACKS


def test_asyncapi_is_switched_on_by_content_under_any_name(tmp_path: Path) -> None:
    document = "asyncapi: 2.6.0\ninfo:\n  title: Events\n  version: 1.0.0\nchannels:\n  orders.created:\n    publish:\n      operationId: orderCreated\n"
    result = _survey(tmp_path, {"events/spec.yml": document})
    assert _packs(result) & CONTRACT_PACKS == {"asyncapi", "jsonschema"}
    assert [u["kind"] for u in result["units"]] == ["asyncapi-document"]


def test_a_header_comment_marks_generated_code_without_a_config(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "openapi.json": '{"openapi": "3.1.0", "info": {"title": "T", "version": "1"}, "paths": {},'
                        ' "webhooks": {"orderPaid": {"post": {"operationId": "onOrderPaid"}}}}',
        "sdk/api.ts": "/* tslint:disable */\n/**\n * NOTE: This class is auto generated by OpenAPI Generator (https://openapi-generator.tech).\n */\nexport class Api {}\n",
        "sdk/models.ts": "/**\n * https://openapi-generator.tech\n */\nexport interface M {}\n",
        "mixed/client.ts": "// This file is auto-generated by @hey-api/openapi-ts\nexport const c = 1;\n",
        "mixed/mine.ts": "export const mine = 1;\n",
    })  # fmt: skip
    generated = _generated(result)
    assert generated["sdk"]["detail"] == {"generated": True, "by": "openapi-generator"}
    assert generated["mixed"]["detail"]["only_files"] == ["mixed/client.ts"]
    entries = _entries(result)
    assert entries[("api-webhooks", "T")]["trigger_kind"] == "event"
    assert ("api-operations", "T") not in entries, "a document with no paths has no operations"
    assert _literals(result, "openapi-webhook") == {"orderPaid"}
    assert _literals(result, "operation-id") == {"onOrderPaid"}


# -- AsyncAPI and JSON Schema -------------------------------------------------------------

ASYNC = {
    "events/asyncapi.yaml": (
        "asyncapi: 2.6.0\n"
        "info:\n"
        "  title: Order events\n"
        "  version: 1.0.0\n"
        "servers:\n"
        "  production:\n"
        "    url: broker.example.com:9092\n"
        "    protocol: kafka\n"
        "  admin:\n"
        "    url: https://admin.example.com\n"
        "    protocol: https\n"
        "channels:\n"
        "  orders.created:\n"
        "    subscribe:\n"
        "      operationId: publishOrderCreated\n"
        "      message:\n"
        "        payload:\n"
        "          $ref: './schemas/order.schema.json'\n"
        "  orders.cancelled:\n"
        "    publish:\n"
        "      operationId: onOrderCancelled\n"
    ),
    "events/schemas/order.schema.json": (
        '{\n  "$schema": "https://json-schema.org/draft/2020-12/schema",\n'
        '  "$id": "https://example.com/schemas/order.schema.json",\n'
        '  "properties": {"customer": {"$ref": "customer.schema.json"},\n'
        '                 "self": {"$ref": "#/$defs/x"},\n'
        '                 "far": {"$ref": "https://example.com/other.json"}}\n}\n'
    ),
    "events/schemas/customer.schema.json": '{"$id": "urn:example:customer", "type": "object"}\n',
    "billing/billing.asyncapi.yml": (
        "asyncapi: 3.0.0\n"
        "info:\n"
        "  title: Billing\n"
        "channels:\n"
        "  invoicePaid:\n"
        "    address: billing/invoice/{id}/paid\n"
        "operations:\n"
        "  onInvoicePaid:\n"
        "    action: receive\n"
        "    channel:\n"
        "      $ref: '#/channels/invoicePaid'\n"
    ),
}  # fmt: skip


def test_asyncapi_channels_brokers_and_schema_links(tmp_path: Path) -> None:
    result = _survey(tmp_path, ASYNC)
    assert {"asyncapi", "jsonschema"} <= _packs(result) and "openapi" not in _packs(result)
    docs = _units(result, "asyncapi-document")
    assert docs["events"]["detail"] == {
        "spec": "asyncapi 2.6.0", "channels": 2, "publish": 1, "subscribe": 1,
    }  # fmt: skip
    assert docs["billing"]["detail"] == {"spec": "asyncapi 3.0.0", "channels": 1, "receive": 1}
    # 3.x: the address is the shared name, not the channel's key.
    assert _literals(result, "channel") == {
        "orders.created", "orders.cancelled", "billing/invoice/{id}/paid",
    }  # fmt: skip
    assert _literals(result, "operation-id") == {
        "publishOrderCreated", "onOrderCancelled", "onInvoicePaid",
    }  # fmt: skip
    entry = _entries(result)[("message-channels", "Order events")]
    assert (entry["count"], entry["trigger_kind"], entry["line"]) == (2, "event", 13)
    # Only a broker protocol proves an outside service. The https admin server does not.
    assert [(r["kind"], r["name"], r["detail"]) for r in result["runtime"]] == [
        ("broker", "production", {"protocol": "kafka", "address": "broker.example.com:9092"})
    ]  # fmt: skip
    refs = _refs(result)
    assert refs[("events/asyncapi.yaml", "events/schemas/order.schema.json")] == "path"
    assert refs[("events/schemas/order.schema.json", "events/schemas/customer.schema.json")] == "path"  # fmt: skip
    assert len(refs) == 2, "a `#/...` and a URL `$ref` name no file"


def test_jsonschema_alone(tmp_path: Path) -> None:
    files = {k: v for k, v in ASYNC.items() if k.startswith("events/schemas/")}
    result = _survey(tmp_path, files)
    assert _packs(result) & CONTRACT_PACKS == {"jsonschema"}
    assert _literals(result, "jsonschema-id") == {
        "https://example.com/schemas/order.schema.json", "urn:example:customer",
    }  # fmt: skip
    languages = {x["language"]: x["role"] for x in result["languages"]}
    assert languages == {"json-schema": "data"}
    assert not result["entry_points"], "a schema starts nothing"


# -- GraphQL ------------------------------------------------------------------------------

GRAPHQL = {
    "server/schema/schema.graphql": (
        '"""The root."""\n'
        "type Query {\n"
        "  # a comment: not(a field)\n"
        '  """\n'
        "  fake: String\n"
        '  """\n'
        "  orders(\n"
        "    first: Int\n"
        "    after: String\n"
        "  ): [Order!]!\n"
        "  order(id: ID!): Order\n"
        "}\n"
        "\n"
        "type Mutation {\n"
        "  createOrder(input: CreateOrderInput!): Order!\n"
        "}\n"
        "\n"
        "type Subscription {\n"
        "  orderChanged(id: ID!): Order!\n"
        "}\n"
    ),
    "server/schema/order.graphql": (
        '#import "./money.graphql"\n'
        "type Order {\n  id: ID!\n  total: Money!\n}\n"
        "input CreateOrderInput {\n  sku: String!\n}\n"
        "extend type Query {\n  me: User\n}\n"
    ),
    "server/schema/money.graphql": "scalar Money\ntype User {\n  id: ID!\n}\n",
    "server/resolvers.ts": "export const resolvers = { Query: { orders: () => [] } };\n",
    "web/src/queries/orders.graphql": (
        "query GetOrders($first: Int) {\n  orders(first: $first) {\n    ...OrderParts\n  }\n}\n"
        "fragment OrderParts on Order {\n  id\n}\n"
        "mutation CreateOrder($input: CreateOrderInput!) {\n  createOrder(input: $input) { id }\n}\n"
    ),
    "web/src/Live.tsx": (
        "const LIVE = gql`\n  subscription OrderChanged($id: ID!) {\n    orderChanged(id: $id) { id }\n  }\n`;\n"
        "type Query = { a: string };\n"
    ),
    "web/codegen.ts": (
        "import type { CodegenConfig } from '@graphql-codegen/cli';\n"
        "const config: CodegenConfig = {\n"
        "  schema: '../server/schema/*.graphql',\n"
        "  documents: ['src/**/*.graphql', 'src/**/*.tsx'],\n"
        "  generates: {\n"
        "    './src/gql/': {\n"
        "      preset: 'client',\n"
        "    },\n"
        "    'src/types.generated.ts': { plugins: ['typescript'] },\n"
        "  },\n"
        "};\n"
        "export default config;\n"
    ),
    "web/src/gql/graphql.ts": "export type Order = { id: string };\n",
    "mobile/.graphqlrc.yml": (
        "schema:\n  - https://api.example.com/graphql\ndocuments: app/**/*.graphql\n"
    ),
    "gateway/gqlgen.yml": (
        "schema:\n  - ../server/schema/schema.graphql\n"
        "exec:\n  filename: graph/generated.go\n"
        "model:\n  filename: graph/model/models_gen.go\n"
    ),
}  # fmt: skip


def test_graphql_schema_roots_and_operations(tmp_path: Path) -> None:
    result = _survey(tmp_path, GRAPHQL)
    assert _packs(result) & CONTRACT_PACKS == {"graphql"}
    schema = _units(result, "graphql-schema")
    assert set(schema) == {"server/schema"}, "operation documents are not a schema"
    assert schema["server/schema"]["detail"] == {
        "files": 3, "query": 3, "mutation": 1, "subscription": 1,
    }  # fmt: skip
    # Arguments over several lines, comments and descriptions are not fields.
    assert _literals(result, "graphql-field") == {
        "Query.orders", "Query.order", "Query.me", "Mutation.createOrder",
        "Subscription.orderChanged",
    }  # fmt: skip
    assert _literals(result, "graphql-operation") == {"GetOrders", "CreateOrder", "OrderChanged"}
    entries = _entries(result)
    calls = entries[("graphql-operations", "server/schema/schema.graphql")]
    assert (calls["count"], calls["trigger_kind"], calls["line"]) == (3, "request", 2)
    pushes = entries[("graphql-subscriptions", "server/schema/schema.graphql")]
    assert (pushes["count"], pushes["trigger_kind"]) == (1, "event")
    assert entries[("graphql-operations", "server/schema/order.graphql")]["count"] == 1
    # A TypeScript type alias called Query is not SDL, and an operation document has no roots.
    assert not [e for e in result["entry_points"] if e["path"].startswith("web/")]


def test_graphql_references_and_codegen(tmp_path: Path) -> None:
    result = _survey(tmp_path, GRAPHQL)
    refs = _refs(result)
    assert refs[("server/schema/order.graphql", "server/schema/money.graphql")] == "path"
    # A glob in a config resolves to each schema file it matches.
    assert refs[("web/codegen.ts", "server/schema/schema.graphql")] == "path"
    assert refs[("web/codegen.ts", "server/schema/order.graphql")] == "path"
    assert refs[("gateway/gqlgen.yml", "server/schema/schema.graphql")] == "path"
    # Types used across files, by name: the operation document uses the schema's types.
    assert refs[("web/src/queries/orders.graphql", "server/schema/order.graphql")] == "name"
    assert refs[("server/schema/schema.graphql", "server/schema/order.graphql")] == "name"
    deps = _deps(result)
    assert ("web", "codegen:graphql-codegen", "../server/schema/*.graphql") in deps
    assert ("web", "graphql-documents", "src/**/*.graphql") in deps
    assert ("web", "graphql-documents", "src/**/*.tsx") in deps
    assert ("mobile", "codegen:graphql-config", "https://api.example.com/graphql") in deps
    assert ("gateway", "codegen:gqlgen", "server/schema/schema.graphql") in deps
    generated = _generated(result)
    assert generated["web/src/gql"]["detail"] == {
        "generated": True, "by": "graphql-codegen", "from": ["../server/schema/*.graphql"],
    }  # fmt: skip
    assert generated["web/src/types.generated.ts"]["path"] == "web/src"
    assert generated["gateway/graph/generated.go"]["detail"]["absent"] is True
    assert generated["gateway/graph/model/models_gen.go"]["detail"]["by"] == "gqlgen"
    assert _units(result, "graphql-schema")["server/schema"]["manifest"].endswith("order.graphql")


def test_graphql_follows_renamed_roots(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "schema.graphqls": "schema {\n  query: RootQuery\n}\ntype RootQuery {\n  ping: String\n}\ntype Query {\n  x: Int\n}\n",
    })  # fmt: skip
    assert "RootQuery.ping" in _literals(result, "graphql-field")


# -- Protocol Buffers ---------------------------------------------------------------------

PROTO = {
    "buf.yaml": "version: v2\nmodules:\n  - path: proto\ndeps:\n  - buf.build/googleapis/googleapis\n",
    "buf.gen.yaml": (
        "version: v2\n"
        "plugins:\n"
        "  - remote: buf.build/protocolbuffers/go\n"
        "    out: gen/go\n"
        "    opt: paths=source_relative\n"
        "  - local: protoc-gen-es\n"
        "    out: web/src/gen\n"
        "inputs:\n"
        "  - directory: proto\n"
    ),
    "proto/acme/orders/v1/orders.proto": (
        'syntax = "proto3";\n'
        "package acme.orders.v1;\n"
        'import "acme/common/v1/money.proto";\n'
        'import "google/protobuf/timestamp.proto";\n'
        'option go_package = "github.com/acme/api/gen/go/acme/orders/v1;ordersv1";\n'
        'option csharp_namespace = "Acme.Orders.V1";\n'
        "// rpc Commented(X) returns (Y);\n"
        "service OrderService {\n"
        "  rpc GetOrder(GetOrderRequest) returns (Order);\n"
        "  rpc WatchOrders(WatchRequest) returns (stream Order);\n"
        "}\n"
        "service AdminService {\n"
        "  rpc Purge(PurgeRequest) returns (PurgeReply) {}\n"
        "}\n"
        "message Order { acme.common.v1.Money total = 1; }\n"
    ),
    "proto/acme/common/v1/money.proto": (
        'syntax = "proto3";\npackage acme.common.v1;\nmessage Money { int64 units = 1; }\n'
    ),
    "gen/go/acme/orders/v1/orders.pb.go": "// Code generated by protoc-gen-go. DO NOT EDIT.\npackage ordersv1\n",
    "gen/go/acme/orders/v1/orders_grpc.pb.go": "// Code generated by protoc-gen-go-grpc. DO NOT EDIT.\npackage ordersv1\n",
    "worker/orders_pb2.py": "# Generated by the protocol buffer compiler.  DO NOT EDIT!\n",
    "worker/orders_pb2_grpc.py": "# Generated by the gRPC Python protocol compiler plugin.\n",
    "worker/main.py": (
        "import grpc\nimport orders_pb2\nimport orders_pb2_grpc\n\n"
        "stub = orders_pb2_grpc.OrderServiceStub(grpc.insecure_channel('orders:50051'))\n"
    ),
    "worker/Makefile": (
        "gen:\n\tpython -m grpc_tools.protoc -I../proto --python_out=. --grpc_python_out=. "
        "../proto/acme/orders/v1/orders.proto\n"
    ),
    "web/src/orders.ts": "import { OrderService } from './gen/acme/orders/v1/orders_pb';\n",
    "native/client.cc": '#include "acme/orders/v1/orders.grpc.pb.h"\n#include <vector>\n',
    "svc/Orders.Api/Orders.Api.csproj": (
        '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <ItemGroup>\n'
        '    <Protobuf Include="..\\..\\proto\\acme\\orders\\v1\\orders.proto" GrpcServices="Server" />\n'
        "  </ItemGroup>\n</Project>\n"
    ),
}  # fmt: skip


def test_protobuf_packages_services_and_wire_names(tmp_path: Path) -> None:
    result = _survey(tmp_path, PROTO)
    assert _packs(result) & CONTRACT_PACKS == {"protobuf"}
    packages = {u["name"]: u for u in result["units"] if u["kind"] == "proto-package"}
    assert packages["acme.orders.v1"]["path"] == "proto/acme/orders/v1"
    assert packages["acme.orders.v1"]["detail"] == {
        "files": 1, "services": ["OrderService", "AdminService"],
    }  # fmt: skip
    assert packages["acme.common.v1"]["detail"] == {"files": 1}
    assert set(_units(result, "buf-module")) == {"proto"}
    entries = _entries(result)
    orders = entries[("grpc-service", "acme.orders.v1.OrderService")]
    assert (orders["count"], orders["trigger_kind"], orders["line"]) == (2, "request", 8)
    assert "1 of them stream" in orders["trigger"]
    assert entries[("grpc-service", "acme.orders.v1.AdminService")]["count"] == 1
    assert _literals(result, "grpc-method") == {
        "/acme.orders.v1.OrderService/GetOrder",
        "/acme.orders.v1.OrderService/WatchOrders",
        "/acme.orders.v1.AdminService/Purge",
    }, "a commented-out rpc is not a method"
    assert _literals(result, "proto-package") == {"acme.orders.v1", "acme.common.v1"}
    assert _literals(result, "proto-go-package") == {"github.com/acme/api/gen/go/acme/orders/v1"}
    assert _literals(result, "proto-csharp-namespace") == {"Acme.Orders.V1"}
    languages = {x["language"]: x for x in result["languages"]}
    assert languages["protobuf"]["files"] == 2 and not languages["protobuf"]["code"]


def test_protobuf_references_point_at_the_contract(tmp_path: Path) -> None:
    result = _survey(tmp_path, PROTO)
    refs = _refs(result)
    orders = "proto/acme/orders/v1/orders.proto"
    # The import is relative to the buf module root, not to the importing file.
    assert refs[(orders, "proto/acme/common/v1/money.proto")] == "path"
    assert not [t for (o, t) in refs if "google/protobuf" in t], (
        "library imports resolve to nothing"
    )
    # Code that names a generated stub is using the contract the stub came from.
    assert refs[("worker/main.py", orders)] == "name"
    assert refs[("web/src/orders.ts", orders)] == "name"
    assert refs[("native/client.cc", orders)] == "name"
    assert refs[("svc/Orders.Api/Orders.Api.csproj", orders)] == "path"


def test_protobuf_stubs_are_left_out_and_reported(tmp_path: Path) -> None:
    result = _survey(tmp_path, PROTO)
    assert not [f for f in result["files"] if f.endswith(("_pb2.py", "_pb2_grpc.py"))]
    assert "worker/main.py" in result["files"]
    dropped = {d["path"] for d in result["ignored"] if d["rule"] == "protobuf pack"}
    assert {"*_pb2.py", "*_pb2_grpc.py"} <= dropped and "*.pb.go" not in dropped
    # Go stubs stay listed (a Go import resolves to the files of a package folder). They are
    # still reported as a generated-code unit, below.
    assert "gen/go/acme/orders/v1/orders_grpc.pb.go" in result["files"]
    stubs = _generated(result)
    # Named by buf.gen.yaml and found on disk: one unit carrying both facts.
    assert stubs["gen/go"]["detail"] == {"generated": True, "by": "buf:go", "from": ["proto"]}
    assert stubs["gen/go/acme/orders/v1"]["detail"] == {
        "generated": True, "by": "protoc", "from": ["proto/acme/orders/v1/orders.proto"], "files": 2,
    }  # fmt: skip
    assert stubs["web/src/gen"]["detail"]["absent"] is True
    # Stubs beside hand-written code: the folder is not all generated, and the unit says so.
    assert stubs["worker"]["detail"] == {
        "generated": True, "by": "protoc", "from": ["proto/acme/orders/v1/orders.proto"],
        "files": 2, "mixed": True,
    }  # fmt: skip
    deps = _deps(result)
    assert ("svc/Orders.Api", "grpc-server", "proto/acme/orders/v1/orders.proto") in deps
    assert ("worker", "codegen:protoc", "proto/acme/orders/v1/orders.proto") in deps
    assert (".", "codegen:buf", "proto") in deps
    assert (".", "buf-module", "buf.build/googleapis/googleapis") in deps


def test_two_protos_with_one_name_link_to_neither(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "a/orders.proto": 'syntax = "proto3";\npackage a;\n',
        "b/orders.proto": 'syntax = "proto3";\npackage b;\nimport "shared.proto";\n',
        "b/shared.proto": 'syntax = "proto3";\npackage b;\n',
        "app.py": "import orders_pb2\n",
    })  # fmt: skip
    refs = _refs(result)
    assert not [o for (o, _) in refs if o == "app.py"]
    assert refs[("b/orders.proto", "b/shared.proto")] == "path"  # beside the importing file
    assert not result["entry_points"] or all(
        e["what"] != "grpc-service" for e in result["entry_points"]
    )


def test_every_contract_pack_has_a_short_guide() -> None:
    from codeatlas.explore.ecosystems import ecosystems

    packs = ecosystems()
    for name in sorted(CONTRACT_PACKS):
        guide = packs[name].guide
        assert guide is not None and guide.is_file(), name
        assert len(guide.read_text(encoding="utf-8").splitlines()) <= 45, name
        assert all(e.trigger and e.trigger_kind for e in packs[name].entries), name


def test_broken_contract_files_are_skipped_not_fatal(tmp_path: Path) -> None:
    result = _survey(tmp_path, {
        "openapi.json": '{"openapi": "3.0.0", "paths": {',
        "asyncapi.yaml": "asyncapi: 2.6.0\nchannels: {a: {}}\n\t- broken\n",
        "buf.gen.yaml": "plugins: [\n",
        "codegen.yml": "schema\n",
        "x.proto": "service\nrpc\n",
        "nswag.json": "[1, 2]",
    })  # fmt: skip
    assert {"openapi", "asyncapi", "protobuf"} <= _packs(result)
    assert not _units(result, "openapi-document") and not _generated(result)
    assert not result["dependencies"] and not result["literals"]


def test_a_script_that_cds_into_a_variable_folder_marks_no_stub_folder(tmp_path: Path) -> None:
    """``cd src/"$1"`` then ``protoc --ts_proto_out=./protos``: the stubs go under each
    service the script is called for, not into ``protos`` beside the script."""
    result = _survey(tmp_path, {
        "pb/demo.proto": 'syntax = "proto3";\npackage demo;\nservice Cart { rpc Get (A) returns (A); }\nmessage A {}\n',
        "gen-proto.sh": (
            "#!/bin/sh\nbase_dir=$(pwd)\n"
            "gen_ts() {\n  cd \"$base_dir\"/src/\"$1\" || return\n"
            "  protoc -I ./pb --ts_proto_out=./protos demo.proto\n  cd \"$base_dir\" || return\n}\n"
            "gen_ts frontend\n"
        ),
        "tools/gen.sh": "cd ../web\nprotoc -I ../pb --ts_proto_out=./stubs demo.proto\n",
        "web/main.ts": "export const a = 1;\n",
    })  # fmt: skip
    stubs = _generated(result)
    assert "protos" not in stubs
    assert "web/stubs" in stubs and stubs["web/stubs"]["detail"]["absent"] is True
