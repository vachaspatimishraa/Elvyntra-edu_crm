import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

/// Hybrid cross-platform Date field supporting both direct YYYY-MM-DD typing
/// and a visual Calendar picker dialog across Web, Android, Linux, and Windows.
class DatePickerField extends StatefulWidget {
  final TextEditingController controller;
  final String labelText;
  final String hintText;
  final DateTime? firstDate;
  final DateTime? lastDate;
  final DateTime? initialDate;
  final bool allowClear;
  final ValueChanged<String>? onChanged;

  const DatePickerField({
    super.key,
    required this.controller,
    required this.labelText,
    this.hintText = 'YYYY-MM-DD',
    this.firstDate,
    this.lastDate,
    this.initialDate,
    this.allowClear = true,
    this.onChanged,
  });

  @override
  State<DatePickerField> createState() => _DatePickerFieldState();
}

class _DatePickerFieldState extends State<DatePickerField> {
  Future<void> _openCalendar() async {
    final first = widget.firstDate ?? DateTime(1950);
    final last = widget.lastDate ?? DateTime(2100);
    DateTime initial = DateTime.tryParse(widget.controller.text.trim()) ??
        widget.initialDate ??
        DateTime.now();
    if (initial.isBefore(first)) initial = first;
    if (initial.isAfter(last)) initial = last;

    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: first,
      lastDate: last,
      initialEntryMode: DatePickerEntryMode.calendar,
    );
    if (picked != null) {
      final formatted = DateFormat('yyyy-MM-dd').format(picked);
      widget.controller.text = formatted;
      widget.onChanged?.call(formatted);
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: widget.controller,
      keyboardType: TextInputType.datetime,
      onChanged: (v) {
        widget.onChanged?.call(v);
        setState(() {});
      },
      decoration: InputDecoration(
        labelText: widget.labelText,
        hintText: widget.hintText,
        suffixIcon: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (widget.allowClear && widget.controller.text.isNotEmpty)
              IconButton(
                tooltip: 'Clear date',
                icon: const Icon(Icons.clear, size: 17),
                onPressed: () {
                  widget.controller.clear();
                  widget.onChanged?.call('');
                  setState(() {});
                },
              ),
            IconButton(
              tooltip: 'Open Calendar',
              icon: const Icon(Icons.calendar_month_outlined, size: 20),
              onPressed: _openCalendar,
            ),
          ],
        ),
      ),
    );
  }
}

/// Hybrid cross-platform Time field supporting both direct HH:MM typing
/// and a visual Clock picker dialog across Web, Android, Linux, and Windows.
class TimePickerField extends StatefulWidget {
  final TextEditingController controller;
  final String labelText;
  final String hintText;
  final ValueChanged<String>? onChanged;

  const TimePickerField({
    super.key,
    required this.controller,
    required this.labelText,
    this.hintText = 'HH:MM',
    this.onChanged,
  });

  @override
  State<TimePickerField> createState() => _TimePickerFieldState();
}

class _TimePickerFieldState extends State<TimePickerField> {
  TimeOfDay _parseTime(String raw) {
    final parts = raw.trim().split(':');
    if (parts.length == 2) {
      final h = int.tryParse(parts[0]);
      final m = int.tryParse(parts[1]);
      if (h != null && m != null && h >= 0 && h < 24 && m >= 0 && m < 60) {
        return TimeOfDay(hour: h, minute: m);
      }
    }
    return TimeOfDay.now();
  }

  Future<void> _openClock() async {
    final initial = _parseTime(widget.controller.text);
    final picked = await showTimePicker(
      context: context,
      initialTime: initial,
      initialEntryMode: TimePickerEntryMode.dial,
      builder: (ctx, child) => MediaQuery(
        data: MediaQuery.of(ctx).copyWith(alwaysUse24HourFormat: true),
        child: child ?? const SizedBox.shrink(),
      ),
    );
    if (picked != null) {
      final formatted =
          '${picked.hour.toString().padLeft(2, '0')}:${picked.minute.toString().padLeft(2, '0')}';
      widget.controller.text = formatted;
      widget.onChanged?.call(formatted);
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: widget.controller,
      keyboardType: TextInputType.datetime,
      onChanged: widget.onChanged,
      decoration: InputDecoration(
        labelText: widget.labelText,
        hintText: widget.hintText,
        suffixIcon: IconButton(
          tooltip: 'Open Clock',
          icon: const Icon(Icons.access_time_outlined, size: 20),
          onPressed: _openClock,
        ),
      ),
    );
  }
}
