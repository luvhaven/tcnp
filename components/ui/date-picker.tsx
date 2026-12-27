"use client"

import * as React from "react"
import { format } from "date-fns"
import { Calendar as CalendarIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { parsePickerDate } from "@/lib/picker-date"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover"

export interface DatePickerProps {
    value: string
    onChange: (value: string) => void
    placeholder?: string
    disabled?: boolean
    /** Point the field's <Label htmlFor> here. */
    id?: string
    "aria-describedby"?: string
    "aria-invalid"?: boolean
}

/**
 * Simple date-only picker (no time)
 * Uses a beautiful calendar popover
 * Returns dates in YYYY-MM-DD format for database compatibility
 */
export function DatePicker({
    value,
    onChange,
    placeholder = "Pick a date",
    disabled = false,
    id,
    "aria-describedby": describedBy,
    "aria-invalid": invalid,
}: DatePickerProps) {
    // Always the form's value, never a copy: a copy kept showing the last
    // vehicle's date after the form was reset or opened for another one.
    const date = parsePickerDate(value)
    const valueId = React.useId()

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    id={id}
                    variant={"outline"}
                    // A label replaces the button's own words for a screen reader,
                    // so the chosen date is given as its description.
                    aria-describedby={[valueId, describedBy].filter(Boolean).join(" ")}
                    aria-invalid={invalid}
                    className={cn(
                        "h-14 w-full justify-start px-3 text-left text-body-lg font-normal aria-[invalid=true]:border-warning-edge sm:h-11",
                        !date && "text-muted-foreground"
                    )}
                    disabled={disabled}
                >
                    <CalendarIcon className="shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span id={valueId}>{date ? format(date, "dd/MM/yyyy") : placeholder}</span>
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                    mode="single"
                    selected={date}
                    defaultMonth={date}
                    // Format as YYYY-MM-DD for database
                    onSelect={(picked) => onChange(picked ? format(picked, "yyyy-MM-dd") : "")}
                    initialFocus
                />
            </PopoverContent>
        </Popover>
    )
}
