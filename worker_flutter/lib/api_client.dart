import 'dart:convert';
import 'dart:io';

import 'package:firebase_app_check/firebase_app_check.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:http/http.dart' as http;

import 'app_log.dart';
import 'telemetry.dart';

/// Callback that returns a Firebase App Check token string, or `null`
/// if no token is available. Injected into [ApiClient] so tests can
/// supply a fake without depending on `FirebaseAppCheck`.
typedef AppCheckTokenProvider = Future<String?> Function({bool forceRefresh});

/// Default [AppCheckTokenProvider] that delegates to the real
/// `FirebaseAppCheck` SDK. Returns `null` on non-macOS platforms
/// (Windows desktop has no `firebase_app_check` support) or when the
/// underlying fetch fails.
Future<String?> defaultAppCheckTokenProvider({
  bool forceRefresh = false,
}) async {
  if (!Platform.isMacOS) return null;
  AppLog.event(
    TelemetryCategory.api,
    'AppCheck: defaultAppCheckTokenProvider: getting token (forceRefresh=$forceRefresh)',
  );
  try {
    final token = await FirebaseAppCheck.instance.getToken(forceRefresh);
    if (token == null) {
      AppLog.event(
        TelemetryCategory.api,
        'AppCheck: defaultAppCheckTokenProvider: returned null token',
      );
    } else {
      AppLog.event(
        TelemetryCategory.api,
        'AppCheck: defaultAppCheckTokenProvider: successfully retrieved token of length ${token.length}',
      );
    }
    return token;
  } catch (e, st) {
    AppLog.event(
      TelemetryCategory.api,
      'AppCheck: defaultAppCheckTokenProvider: getToken failed: $e\n$st',
    );
    return null;
  }
}

/// Thin auth'd HTTP client for the MBS Next.js API.
///
/// Every request attaches `Authorization: Bearer <Firebase ID token>`
/// (refreshed by `firebase_auth` if expired). When the API still rejects
/// the token (401), the client forces a token refresh and sends the
/// request once more, so a stale cached token never costs a claim or a
/// result report. Non-2xx responses
/// surface the API's `error` field as the thrown message when
/// available — the API standardizes on `{ error: string }` for failures.
class ApiClient {
  ApiClient({
    required this.baseUrl,
    http.Client? client,
    FirebaseAuth? auth,
    AppCheckTokenProvider? appCheckTokenProvider,
  }) : _http = client ?? http.Client(),
       _authOverride = auth,
       _appCheckTokenProvider =
           appCheckTokenProvider ?? defaultAppCheckTokenProvider;

  final String baseUrl;
  final http.Client _http;
  final FirebaseAuth? _authOverride;
  final AppCheckTokenProvider _appCheckTokenProvider;

  /// Resolved per request, not at construction, so the engine can build a
  /// client at boot without touching `FirebaseAuth.instance` before the
  /// AuthGate runs (see `_bootEngine` in main.dart).
  FirebaseAuth get _auth => _authOverride ?? FirebaseAuth.instance;

  Future<Map<String, dynamic>> postJson(
    String path,
    Map<String, dynamic> body,
  ) async {
    final resp = await _send(
      (headers) => _http.post(
        Uri.parse('$baseUrl$path'),
        headers: headers,
        body: json.encode(body),
      ),
    );
    return _decode(resp, path);
  }

  Future<Map<String, dynamic>> patchJson(
    String path,
    Map<String, dynamic> body,
  ) async {
    final resp = await _send(
      (headers) => _http.patch(
        Uri.parse('$baseUrl$path'),
        headers: headers,
        body: json.encode(body),
      ),
    );
    return _decode(resp, path);
  }

  Future<Map<String, dynamic>> getJson(String path) async {
    final resp = await _send(
      (headers) => _http.get(Uri.parse('$baseUrl$path'), headers: headers),
    );
    return _decode(resp, path);
  }

  Future<void> delete(String path) async {
    final resp = await _send(
      (headers) => _http.delete(Uri.parse('$baseUrl$path'), headers: headers),
    );
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      _decode(resp, path);
    }
  }

  /// Send [request] with the current ID token. On a 401, force a fresh
  /// token and send it once more.
  ///
  /// `getIdToken()` hands back the cached token while the SDK thinks it is
  /// still valid. On the Windows worker the API has rejected a token it
  /// returned (MAGIC-BRACKET-WORKER-J), and the worker lost that claim. A
  /// second 401, after a forced refresh, means the sign-in itself is gone,
  /// and [_decode] reports it as [ApiAuthException].
  Future<http.Response> _send(
    Future<http.Response> Function(Map<String, String> headers) request,
  ) async {
    final resp = await request(await _headers());
    if (resp.statusCode != 401) return resp;
    AppLog.event(
      TelemetryCategory.api,
      'API rejected the ID token; refreshing it and retrying once',
    );
    return request(await _headers(forceRefreshToken: true));
  }

  Future<Map<String, String>> _headers({bool forceRefreshToken = false}) async {
    final user = _auth.currentUser;
    if (user == null) {
      throw const ApiAuthException('Not signed in');
    }
    final token = await user.getIdToken(forceRefreshToken);
    final headers = <String, String>{
      'Authorization': 'Bearer $token',
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-MBS-Client': 'desktop-worker',
    };
    final appCheckToken = await _appCheckToken();
    if (appCheckToken != null) headers['X-Firebase-AppCheck'] = appCheckToken;
    return headers;
  }

  /// Fetch a Firebase App Check token to attest this request comes from
  /// the legitimate app rather than a script with a stolen ID token.
  /// Returns `null` on platforms where App Check isn't wired up (Windows
  /// desktop has no `firebase_app_check` support) or when the underlying
  /// fetch fails.
  Future<String?> _appCheckToken() =>
      _appCheckTokenProvider(forceRefresh: false);

  Map<String, dynamic> _decode(http.Response resp, String path) {
    Map<String, dynamic>? body;
    if (resp.body.isNotEmpty) {
      try {
        final decoded = json.decode(resp.body);
        if (decoded is Map<String, dynamic>) body = decoded;
      } catch (_) {
        // non-JSON; fall through to status-code message
      }
    }
    if (resp.statusCode == 401) {
      final msg =
          body?['error']?.toString() ??
          'Auth token rejected; please sign in again';
      throw ApiAuthException(msg);
    }
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      final msg =
          body?['error']?.toString() ?? 'HTTP ${resp.statusCode} on $path';
      throw ApiException(msg, status: resp.statusCode);
    }
    return body ?? const {};
  }
}

class ApiException implements Exception {
  const ApiException(this.message, {this.status});
  final String message;
  final int? status;
  @override
  String toString() => message;
}

class ApiAuthException extends ApiException {
  const ApiAuthException(super.message) : super(status: 401);
}
