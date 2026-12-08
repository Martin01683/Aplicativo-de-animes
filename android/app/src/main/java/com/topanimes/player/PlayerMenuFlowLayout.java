package com.topanimes.player;

import android.content.Context;
import android.view.View;
import android.view.ViewGroup;

/**
 * Lays its children out in lines that wrap, like the web's flex-wrap (audio chips, a title with
 * its badges). Each line is as tall as its tallest child; the others are centered in it.
 */
final class PlayerMenuFlowLayout extends ViewGroup {
    private final int horizontalGap;
    private final int verticalGap;

    PlayerMenuFlowLayout(Context context, int horizontalGap, int verticalGap) {
        super(context);
        this.horizontalGap = horizontalGap;
        this.verticalGap = verticalGap;
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        boolean bounded = MeasureSpec.getMode(widthMeasureSpec) != MeasureSpec.UNSPECIFIED;
        int maxWidth = bounded
            ? Math.max(0, MeasureSpec.getSize(widthMeasureSpec) - getPaddingLeft() - getPaddingRight())
            : Integer.MAX_VALUE;
        // A child can be as wide as a whole line, never wider: a long label wraps inside it.
        int childWidthSpec = bounded
            ? MeasureSpec.makeMeasureSpec(maxWidth, MeasureSpec.AT_MOST)
            : MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED);
        int childHeightSpec = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED);

        int lineWidth = 0;
        int lineHeight = 0;
        int widest = 0;
        int height = 0;
        boolean lineHasChild = false;
        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child.getVisibility() == GONE) continue;
            child.measure(childWidthSpec, childHeightSpec);
            int width = child.getMeasuredWidth();
            if (lineHasChild && lineWidth + horizontalGap + width > maxWidth) {
                widest = Math.max(widest, lineWidth);
                height += lineHeight + verticalGap;
                lineWidth = 0;
                lineHeight = 0;
                lineHasChild = false;
            }
            lineWidth += (lineHasChild ? horizontalGap : 0) + width;
            lineHeight = Math.max(lineHeight, child.getMeasuredHeight());
            lineHasChild = true;
        }
        widest = Math.max(widest, lineWidth);
        height += lineHeight;
        setMeasuredDimension(
            resolveSize(widest + getPaddingLeft() + getPaddingRight(), widthMeasureSpec),
            resolveSize(height + getPaddingTop() + getPaddingBottom(), heightMeasureSpec)
        );
    }

    @Override
    protected void onLayout(boolean changed, int left, int top, int right, int bottom) {
        int maxWidth = Math.max(0, right - left - getPaddingLeft() - getPaddingRight());
        int lineTop = getPaddingTop();
        int start = 0;
        int count = getChildCount();
        while (start < count) {
            // Finds the children of this line and its height, then places them.
            int end = start;
            int lineWidth = 0;
            int lineHeight = 0;
            boolean lineHasChild = false;
            while (end < count) {
                View child = getChildAt(end);
                if (child.getVisibility() != GONE) {
                    int width = child.getMeasuredWidth();
                    if (lineHasChild && lineWidth + horizontalGap + width > maxWidth) break;
                    lineWidth += (lineHasChild ? horizontalGap : 0) + width;
                    lineHeight = Math.max(lineHeight, child.getMeasuredHeight());
                    lineHasChild = true;
                }
                end++;
            }
            boolean rtl = getLayoutDirection() == LAYOUT_DIRECTION_RTL;
            int x = rtl ? right - left - getPaddingRight() : getPaddingLeft();
            for (int i = start; i < end; i++) {
                View child = getChildAt(i);
                if (child.getVisibility() == GONE) continue;
                int width = child.getMeasuredWidth();
                int height = child.getMeasuredHeight();
                int childTop = lineTop + (lineHeight - height) / 2;
                if (rtl) {
                    child.layout(x - width, childTop, x, childTop + height);
                    x -= width + horizontalGap;
                } else {
                    child.layout(x, childTop, x + width, childTop + height);
                    x += width + horizontalGap;
                }
            }
            lineTop += lineHeight + verticalGap;
            start = end;
        }
    }
}
