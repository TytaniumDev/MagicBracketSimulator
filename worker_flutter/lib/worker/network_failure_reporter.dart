import 'dart:async';
import 'dart:io';

import 'package:http/http.dart' as http;

/// True when [error] means the request never got an answer from the API:
/// it timed out, or the connection could not be made or was dropped.
///
/// These are expected whenever the computer is offline, most often in the
/// first moments after it wakes from sleep, before the network is back.
/// Anything else (an HTTP error status, a sign-in problem, a bad response)
/// means the API did answer, so it is a real error.
bool isNetworkFailure(Object error) =>
    error is TimeoutException ||
    error is SocketException ||
    error is http.ClientException;

/// Sends one error to Sentry, with [extra] attached to the event.
typedef ErrorCapture = Future<void> Function(
  Object error,
  StackTrace stack,
  Map<String, dynamic> extra,
);

/// Decides which failures of a repeating request reach Sentry.
///
/// A worker that is offline for a moment (MAGIC-BRACKET-WORKER-B: a claim
/// timed out right after the computer woke from sleep) is not a bug, so a
/// [isNetworkFailure] is held back until [reportAfter] of them happen in a
/// row, which points at the API or the network being down for real. That
/// streak is reported once, with its length, and not again until a request
/// gets through. Every other failure is reported at once, as before.
///
/// Held-back failures are not silent: the caller still logs them, and the
/// app log turns every line into a Sentry breadcrumb, so they show on the
/// next event that is sent.
class NetworkFailureReporter {
  NetworkFailureReporter({required ErrorCapture capture, this.reportAfter = 3})
    : assert(reportAfter >= 1),
      _capture = capture;

  final ErrorCapture _capture;

  /// How many network failures in a row it takes to report one.
  final int reportAfter;

  int _streak = 0;

  /// Network failures since the last request that got an answer.
  int get consecutiveNetworkFailures => _streak;

  /// Record a failed request, and report it if it should be reported.
  Future<void> failed(Object error, StackTrace stack) async {
    if (!isNetworkFailure(error)) {
      // The API answered, so the network is fine.
      _streak = 0;
      await _capture(error, stack, const {});
      return;
    }
    _streak++;
    if (_streak == reportAfter) {
      await _capture(error, stack, {'consecutiveNetworkFailures': _streak});
    }
  }

  /// Record a request that got an answer, which ends any streak.
  void succeeded() => _streak = 0;
}
