package io.taskflow;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.net.*;
import java.security.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.*;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.filter.OncePerRequestFilter;

@RestController
@RequestMapping("/api/v1")
class Access {
  private final Store store;
  private final String password;
  private final Set<String> allowed = new TreeSet<>();

  Access(Store store, Environment env, @Value("${ADMIN_TOKEN}") String password) {
    this.store = store;
    this.password = password;
    if (password.length() < 16)
      throw new IllegalStateException("Set ADMIN_TOKEN to at least 16 characters");
    if (env.acceptsProfiles(Profiles.of("dev"))) {
      String demo = env.getProperty("DEMO_HOST", "127.0.0.1");
      if (!List.of("demo", "127.0.0.1").contains(demo))
        throw new IllegalArgumentException("Invalid demo host");
      for (String url : env.getRequiredProperty("taskflow.dev-endpoints").split(",")) {
        URI uri = URI.create(url);
        if (!"http".equals(uri.getScheme())
            || !demo.equals(uri.getHost())
            || uri.getPort() < 1
            || uri.getPort() > 65535
            || uri.getUserInfo() != null
            || uri.getQuery() != null
            || uri.getFragment() != null)
          throw new IllegalArgumentException("Invalid development endpoint");
        allowed.add(url);
      }
    }
    for (String url : env.getProperty("APPROVED_URLS", "").split(",")) {
      if (!url.isBlank()) {
        if (!safe(url))
          throw new IllegalArgumentException(
              "Expected approved HTTPS destination with public IPv4 address");
        allowed.add(url);
      }
    }
  }

  // OkHttp uses this exact result to connect. No unchecked second lookup.
  static List<InetAddress> resolve(String host) throws UnknownHostException {
    var addresses =
        Arrays.stream(InetAddress.getAllByName(host))
            .filter(ip -> ip instanceof Inet4Address)
            .toList();
    if (addresses.isEmpty() || addresses.stream().anyMatch(ip -> !isPublic(ip)))
      throw new UnknownHostException("Blocked network");
    return addresses;
  }

  private static boolean isPublic(InetAddress ip) {
    int a = ip.getAddress()[0] & 255, b = ip.getAddress()[1] & 255;
    return !ip.isSiteLocalAddress()
        && !ip.isLoopbackAddress()
        && !ip.isLinkLocalAddress()
        && a > 0
        && a < 224
        && !(a == 100 && b >= 64 && b <= 127)
        && !(a == 198 && (b == 18 || b == 19))
        && !(a == 192 && b == 0)
        && !ip.getHostAddress().equals("168.63.129.16");
  }

  static boolean safe(String url) {
    try {
      URI u = URI.create(url);
      if (!"https".equals(u.getScheme())
          || u.getUserInfo() != null
          || u.getQuery() != null
          || u.getFragment() != null
          || u.getHost() == null
          || u.getHost().contains(":")) return false;
      return !resolve(u.getHost()).isEmpty();
    } catch (Exception invalid) {
      return false;
    }
  }

  URI destination(String name) {
    String url =
        store.one("select endpoint from destinations where name=?", name).path("endpoint").asText();
    if (!allowed.contains(url)) throw new IllegalArgumentException("Destination disabled");
    return URI.create(url);
  }

  @Bean
  SecurityFilterChain chain(HttpSecurity http) throws Exception {
    return http.csrf(c -> c.disable())
        .sessionManagement(c -> c.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .exceptionHandling(c -> c.authenticationEntryPoint((req, res, e) -> res.sendError(401)))
        .authorizeHttpRequests(
            a ->
                a.requestMatchers("/api/v1/admin/**")
                    .hasRole("ADMIN")
                    .requestMatchers("/api/**")
                    .authenticated()
                    .anyRequest()
                    .permitAll())
        .addFilterBefore(
            new OncePerRequestFilter() {
              protected void doFilterInternal(
                  HttpServletRequest req, HttpServletResponse res, FilterChain chain)
                  throws IOException, ServletException {
                String header = req.getHeader("Authorization");
                if (header != null && header.startsWith("Bearer ")) {
                  String token = header.substring(7);
                  boolean admin = MessageDigest.isEqual(password.getBytes(), token.getBytes());
                  String user =
                      admin
                          ? "admin"
                          : store
                              .rows("select id from credentials where digest=?", Store.hash(token))
                              .stream()
                              .findFirst()
                              .map(n -> "key-" + n.get("id"))
                              .orElse(null);
                  if (user != null)
                    SecurityContextHolder.getContext()
                        .setAuthentication(
                            new UsernamePasswordAuthenticationToken(
                                user,
                                null,
                                List.of(
                                    new SimpleGrantedAuthority(
                                        admin ? "ROLE_ADMIN" : "ROLE_API"))));
                }
                chain.doFilter(req, res);
              }
            },
            AnonymousAuthenticationFilter.class)
        .build();
  }

  record Registration(String name, String endpoint) {
    Registration {
      if (name == null || !name.matches("[\\w.-]{1,64}"))
        throw new IllegalArgumentException(
            "Use 1–64 letters, numbers, dots, underscores or hyphens");
    }
  }

  @GetMapping("/admin/settings")
  public Object settings() {
    return Map.of(
        "allowed",
        allowed,
        "destinations",
        store.rows("select name,endpoint from destinations order by name"),
        "keys",
        store.rows("select id,name,created from credentials order by id desc"));
  }

  @PostMapping("/admin/destinations")
  public void add(@RequestBody Registration r) {
    if (r.endpoint == null || !allowed.contains(r.endpoint))
      throw new IllegalArgumentException("Not approved");
    store.db().update("insert into destinations values(?,?)", r.name, r.endpoint);
  }

  @PostMapping("/admin/keys")
  public Object generate(@RequestBody Registration r) {
    byte[] bytes = new byte[32];
    new SecureRandom().nextBytes(bytes);
    String token = "tf_" + HexFormat.of().formatHex(bytes);
    store
        .db()
        .update("insert into credentials(name,digest) values(?,?)", r.name, Store.hash(token));
    return Map.of("secret", token);
  }

  @DeleteMapping("/admin/keys/{id}")
  public void revoke(@PathVariable long id) {
    store.db().update("delete from credentials where id=?", id);
  }
}
