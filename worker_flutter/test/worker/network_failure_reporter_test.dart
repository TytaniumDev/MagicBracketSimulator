import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:worker_flutter/api_client.dart';
import 'package:worker_flutter/worker/network_failure_reporter.dart';

void main() {
  group('isNetworkFailure', () {
    test('is true when the API never answered', () {
      expect(isNetworkFailure(TimeoutException('claim')), isTrue);
      expect(isNetworkFailure(const SocketException('down')), isTrue);
      expect(isNetworkFailure(http.ClientException('reset')), isTrue);
    });

    test('is false when the API answered with an error', () {
      expect(isNetworkFailure(const ApiException('boom', status: 500)), false);
      expect(isNetworkFailure(const ApiAuthException('Not signed in')), false);
      expect(isNetworkFailure(StateError('bad body')), isFalse);
    });
  });

  group('NetworkFailureReporter', () {
    late List<(Object, Map<String, dynamic>)> captured;
    late NetworkFailureReporter reporter;

    setUp(() {
      captured = [];
      reporter = NetworkFailureReporter(
        capture: (error, stack, extra) async => captured.add((error, extra)),
        reportAfter: 3,
      );
    });

    test(
      'holds back a one-off timeout, like a claim right after wake',
      () async {
        await reporter.failed(TimeoutException('claim'), StackTrace.current);
        reporter.succeeded();
        await reporter.failed(TimeoutException('claim'), StackTrace.current);

        expect(captured, isEmpty);
        expect(reporter.consecutiveNetworkFailures, 1);
      },
    );

    test('reports a streak once when it reaches reportAfter', () async {
      for (var i = 0; i < 5; i++) {
        await reporter.failed(TimeoutException('claim'), StackTrace.current);
      }

      expect(captured, hasLength(1));
      expect(captured.single.$1, isA<TimeoutException>());
      expect(captured.single.$2, {'consecutiveNetworkFailures': 3});
    });

    test('a new streak after a success is reported again', () async {
      for (var i = 0; i < 3; i++) {
        await reporter.failed(TimeoutException('claim'), StackTrace.current);
      }
      reporter.succeeded();
      for (var i = 0; i < 3; i++) {
        await reporter.failed(
          const SocketException('down'),
          StackTrace.current,
        );
      }

      expect(captured, hasLength(2));
    });

    test('reports any other failure at once and ends the streak', () async {
      await reporter.failed(TimeoutException('claim'), StackTrace.current);
      await reporter.failed(TimeoutException('claim'), StackTrace.current);
      await reporter.failed(
        const ApiException('boom', status: 500),
        StackTrace.current,
      );
      await reporter.failed(TimeoutException('claim'), StackTrace.current);

      expect(captured, hasLength(1));
      expect(captured.single.$1, isA<ApiException>());
      expect(captured.single.$2, isEmpty);
      expect(reporter.consecutiveNetworkFailures, 1);
    });
  });
}
