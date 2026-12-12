# Field guide: Spring Boot

True of every Spring Boot application, and not something the survey can decide for you. Assumes Spring Boot 2.x to 4.x (Spring Framework 5 to 7, `javax.*` before Boot 3, `jakarta.*` from Boot 3), annotation-based configuration, Java or Kotlin. Boot 4 splits the starters into smaller modules and auto-configures HTTP service clients (`@HttpExchange` interfaces) and API versioning; the file layout the survey reads is unchanged. Read the `jvm` guide first: modules, imports and source roots are explained there.

Checked: 2026-12-12 against https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Release-Notes and https://spring.io/blog/2025/10/28/modularizing-spring-boot.

## What the files mean

- **The class with `@SpringBootApplication` is the application.** Its `main` calls `SpringApplication.run`. Its package is the scan root: every annotated class in that package or below becomes a bean. A class outside it is not picked up unless something imports it.
- **Stereotypes say the role.** `@RestController`/`@Controller` take requests, `@Service` holds logic, `@Repository` or an interface extending `JpaRepository`/`CrudRepository` talks to the store, `@Component` is anything else, `@Configuration` with `@Bean` methods builds objects by hand, `@Entity` is a table row.
- **`application.properties` / `application.yml`** in `src/main/resources` is the configuration. `application-<profile>.*` overrides it when that profile is active. The survey lists the application's own keys as `config-key` literals (framework keys under `spring.`, `server.`, `management.`, `logging.` are not listed), and proposes a `datastore` or `broker` row in `runtime` when a key proves one (`spring.data.redis.host`, `spring.kafka.bootstrap-servers`). A JDBC URL in `spring.datasource.url` is the datastore pack's row: one store, one row.

## Where execution starts

One survey line per file and kind: `spring-boot-app` (start-up), `http-routes` (a controller, with its class-level path as the name and the route count), `schedule` (`@Scheduled`), `message-listener` (`@KafkaListener`, `@RabbitListener`, `@JmsListener`), `app-event-listener` (`@EventListener`, in-process), `startup-runner` (`CommandLineRunner`, `ApplicationRunner`). `bean-wiring` marks files of `@Bean` methods: not a trigger, a place to read wiring. Fold it into the start-up flow or tag it `minor-entry`.

## Links, and why most are invisible

- **Dependency injection is not in the survey, and cannot be.** Nothing in the code calls `new OrderService(...)`. The container reads each bean's constructor parameters (or `@Autowired` fields) and passes in the bean whose type matches. No line connects the two.
- **How to read it anyway:** open the class and look at its constructor parameters and `final` fields (Kotlin: the primary constructor; Lombok: the fields under `@RequiredArgsConstructor`). Each parameter type is a dependency, and the survey's `refs` already has that edge as an import or a same-package name. So: a reference from a controller to a service type is almost always an injected call. Write it as `calls`, and cite the field or constructor line plus the line that calls a method on it.
- **When the parameter is an interface,** the bean is whichever class implements it. Search for `implements X`. With several, `@Primary`, `@Qualifier("name")`, `@Profile` or `@ConditionalOn...` decides. A `@Bean` method in a `@Configuration` class may construct it instead: that is what `bean-wiring` files are for.
- **Other links no line states:** Spring Data derives queries from repository method names (`findByEmail`) and tables from entity class names when `@Table` is absent. `@Transactional`, `@Cacheable`, `@Async` and security annotations wrap a method in a proxy. Filters, interceptors, `@ControllerAdvice` and auto-configuration from starters on the classpath run with no reference to them. `ApplicationEventPublisher.publishEvent(x)` reaches every `@EventListener` whose parameter type matches.
- **Outside the process:** `route` literals are paths served (class prefix already joined). `http-call` literals are paths or URLs called (Feign methods, `@HttpExchange` / `@GetExchange` client interfaces, RestTemplate, `baseUrl`). `spring-service` is a Feign client's target or this application's `spring.application.name`. `topic`, `queue`, `table`, `collection`, `env` and `spring-profile` are what they say. A value like `${orders.topic}` is a placeholder: look the key up in the configuration.

## Story skeleton

Request: client -> security filter chain -> `DispatcherServlet` -> controller method (path from `route`) -> service (`@Transactional` boundary) -> repository -> database -> entity mapped to a response DTO -> JSON. Message: broker -> listener method -> service -> repository or an outgoing send. Timer: `@Scheduled` method -> service -> store. Start-up: `main` -> component scan -> `@Bean` methods -> runners and `ApplicationReadyEvent`.

## Traps

- **Presence is by build file.** The pack is on where a `pom.xml`, `build.gradle(.kts)` or version catalog names `springframework`. A build that gets Spring only through a company parent POM or a convention plugin kept elsewhere is missed.
- **Only what is on the annotation's line is read.** Paths given as constants, annotations broken across lines, and the second and later names of a list are missed. WebFlux functional routes (`RouterFunctions.route()`, Kotlin `router { }`), `@MessageMapping`, GraphQL and gRPC endpoints are not detected. Look for them.
- **A `@FeignClient` interface looks like a controller.** Its mappings are calls going out. The survey lists them as `http-call`, not routes. The same holds for an `@HttpExchange` interface, unless a `@RestController` implements it to serve those paths: then they are routes the survey lists as calls.
- **Profiles change the graph.** A `@Profile("x")` bean exists only when `x` is active. Say which profile a flow assumes when it matters.
- **Tests start their own context** (`@SpringBootTest`, `@WebMvcTest`). They are not application entry points.
- **Do not make an entity per bean.** Controllers, services and repositories of one feature are usually one package: group them.
