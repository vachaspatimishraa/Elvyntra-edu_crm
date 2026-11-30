import 'dart:typed_data';
import 'package:dio/dio.dart';
import '../config/app_config.dart';

class ApiException implements Exception {
  final String message;
  final int? statusCode;
  final String? code;

  ApiException(this.message, {this.statusCode, this.code});

  @override
  String toString() => message;
}

class ApiClient {
  final Dio _dio;
  String? _token;
  String? _organizationId;
  void Function()? onUnauthorized;

  ApiClient({String? baseUrl})
      : _dio = Dio(
          BaseOptions(
            baseUrl: baseUrl ?? AppConfig.apiBaseUrl,
            connectTimeout: const Duration(seconds: 15),
            receiveTimeout: const Duration(seconds: 30),
            headers: {'Content-Type': 'application/json'},
          ),
        ) {
    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) {
          if (_token != null && _token!.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $_token';
          }
          if (_organizationId != null && _organizationId!.isNotEmpty) {
            options.headers['X-Organization-Id'] = _organizationId;
          }
          handler.next(options);
        },
        onError: (err, handler) {
          if (err.response?.statusCode == 401 && !err.requestOptions.path.contains('/auth/login')) {
            onUnauthorized?.call();
          }
          handler.next(err);
        },
      ),
    );
  }

  void setAuth({String? token, String? organizationId}) {
    _token = token;
    _organizationId = organizationId;
  }

  String? get token => _token;
  String? get organizationId => _organizationId;

  ApiException _mapError(Object err) {
    if (err is DioException) {
      final data = err.response?.data;
      if (data is Map && data['error'] is Map) {
        final errMap = data['error'] as Map;
        return ApiException(
          errMap['message']?.toString() ?? 'Request failed',
          statusCode: err.response?.statusCode,
          code: errMap['code']?.toString(),
        );
      }
      if (err.type == DioExceptionType.connectionError || err.type == DioExceptionType.connectionTimeout) {
        return ApiException('Unable to reach server at ${AppConfig.apiBaseUrl}');
      }
      return ApiException(err.message ?? 'Network request error', statusCode: err.response?.statusCode);
    }
    return ApiException(err.toString());
  }

  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async {
    try {
      final res = await _dio.get<Map<String, dynamic>>(path, queryParameters: query);
      return res.data ?? {};
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> post(String path, {dynamic data}) async {
    try {
      final res = await _dio.post<Map<String, dynamic>>(path, data: data);
      return res.data ?? {};
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> patch(String path, {dynamic data}) async {
    try {
      final res = await _dio.patch<Map<String, dynamic>>(path, data: data);
      return res.data ?? {};
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> put(String path, {dynamic data}) async {
    try {
      final res = await _dio.put<Map<String, dynamic>>(path, data: data);
      return res.data ?? {};
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> delete(String path) async {
    try {
      final res = await _dio.delete<Map<String, dynamic>>(path);
      return res.data ?? {};
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<Map<String, dynamic>> uploadMultipart(
    String path, {
    required Map<String, dynamic> fields,
    required String fileName,
    Uint8List? bytes,
    String? filePath,
  }) async {
    try {
      final multipartFile = bytes != null
          ? MultipartFile.fromBytes(bytes, filename: fileName)
          : await MultipartFile.fromFile(filePath!, filename: fileName);
      final formData = FormData.fromMap({
        ...fields,
        'file': multipartFile,
      });
      final res = await _dio.post<Map<String, dynamic>>(
        path,
        data: formData,
        options: Options(contentType: 'multipart/form-data'),
      );
      return res.data ?? {};
    } catch (e) {
      throw _mapError(e);
    }
  }

  Future<Uint8List> downloadBytes(String path) async {
    try {
      final res = await _dio.get<List<int>>(
        path,
        options: Options(responseType: ResponseType.bytes),
      );
      return Uint8List.fromList(res.data ?? []);
    } catch (e) {
      throw _mapError(e);
    }
  }
}
