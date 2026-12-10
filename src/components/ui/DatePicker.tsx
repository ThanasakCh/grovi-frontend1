// Rice pages' date field: now the app-wide AppDatePicker (one look everywhere, no native month/year
// <select> in the calendar). Same props and the same "YYYY-MM-DD" value as before; no clear button
// (the old picker had none).
import { AppDatePicker } from './AppDatePicker';

export interface DatePickerProps {
  value?: string | Date | null;
  onChange: (date: string) => void;
  placeholder?: string;
  minDate?: Date;
  maxDate?: Date;
  disabled?: boolean;
  className?: string;
}

function DatePicker({ value, onChange, placeholder, minDate, maxDate, disabled, className }: DatePickerProps) {
  return (
    <AppDatePicker
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      min={minDate}
      max={maxDate}
      disabled={disabled}
      clearable={false}
      className={className}
    />
  );
}

export default DatePicker;
