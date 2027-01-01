"use client"

import * as React from "react"
import { format } from "date-fns"
import { Calendar as CalendarIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { atTime, parsePickerDate, parseTime } from "@/lib/picker-date"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "@/components/ui/popover"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export interface DateTimePickerProps {
    value: string
    onChange: (value: string) => void
    placeholder?: string
    disabled?: boolean
    minDate?: Date
    /** Point the field's <Label htmlFor> here. */
    id?: string
    "aria-describedby"?: string
    "aria-invalid"?: boolean
}

export function DateTimePicker({
    value,
    onChange,
    placeholder = "Pick a date and time",
    disabled = false,
    minDate,
    id,
    "aria-describedby": describedBy,
    "aria-invalid": invalid,
}: DateTimePickerProps) {
    // Always the form's value, never a copy (see date-picker.tsx).
    const date = parsePickerDate(value)
    // The time chosen before there is a day to put it on.
    const [timeForLater, setTimeForLater] = React.useState("12:00")
    const time = date ? format(date, "HH:mm") : timeForLater
    // What is in the time box while it is being edited. A half-typed or cleared
    // time stays on screen but is not a time yet, so nothing is sent and the
    // last complete one still counts.
    const [draftTime, setDraftTime] = React.useState<string | null>(null)
    const valueId = React.useId()
    const timeId = React.useId()

    const handleDateSelect = (picked: Date | undefined) => {
        const next = picked && atTime(picked, time)
        // Format as ISO string for database
        onChange(next ? next.toISOString() : "")
    }

    const handleTimeChange = (typed: string) => {
        setDraftTime(typed)
        if (!parseTime(typed)) return
        setTimeForLater(typed)
        const next = date && atTime(date, typed)
        if (next) onChange(next.toISOString())
    }

    return (
        <div className="flex gap-2">
            <Popover>
                <PopoverTrigger asChild>
                    <Button
                        id={id}
                        variant={"outline"}
                        aria-describedby={[valueId, describedBy].filter(Boolean).join(" ")}
                        aria-invalid={invalid}
                        className={cn(
                            "h-14 flex-1 justify-start px-3 text-left text-body-lg font-normal aria-[invalid=true]:border-warning-edge sm:h-11",
                            !date && "text-muted-foreground"
                        )}
                        disabled={disabled}
                    >
                        <CalendarIcon className="shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span id={valueId}>{date ? `${format(date, "dd/MM/yyyy")} ${time}` : placeholder}</span>
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                        mode="single"
                        selected={date}
                        defaultMonth={date}
                        onSelect={handleDateSelect}
                        disabled={(d) => {
                            if (minDate) {
                                const min = new Date(minDate)
                                min.setHours(0, 0, 0, 0)
                                return d < min
                            }
                            return false
                        }}
                        initialFocus
                    />
                    <div className="p-3 border-t">
                        <Label htmlFor={timeId} className="mb-1.5 block">Time</Label>
                        <Input
                            id={timeId}
                            type="time"
                            value={draftTime ?? time}
                            onChange={(e) => handleTimeChange(e.target.value)}
                            onBlur={() => setDraftTime(null)}
                            className="w-full"
                        />
                    </div>
                </PopoverContent>
            </Popover>
        </div>
    )
}
