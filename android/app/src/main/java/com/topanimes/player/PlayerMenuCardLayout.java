package com.topanimes.player;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import android.widget.LinearLayout;

/**
 * Vertical card container for the player menus: stays compact (wrap_content) when its items fit,
 * and caps only its scrollable body (vlc_settings_body_stack) to the remaining height under the
 * fixed header and pinned top bar when content overflows, so the card can rise up to the top edge
 * of the screen without clipping the scrollbar or scrolling the pinned controls.
 */
public final class PlayerMenuCardLayout extends LinearLayout {
    public PlayerMenuCardLayout(Context context) {
        super(context);
        setOrientation(VERTICAL);
    }

    public PlayerMenuCardLayout(Context context, AttributeSet attrs) {
        super(context, attrs);
        setOrientation(VERTICAL);
    }

    public PlayerMenuCardLayout(Context context, AttributeSet attrs, int defStyleAttr) {
        super(context, attrs, defStyleAttr);
        setOrientation(VERTICAL);
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        int heightMode = MeasureSpec.getMode(heightMeasureSpec);
        int maxHeight = MeasureSpec.getSize(heightMeasureSpec);
        if (heightMode != MeasureSpec.AT_MOST || maxHeight <= 0) {
            super.onMeasure(widthMeasureSpec, heightMeasureSpec);
            return;
        }

        int width = MeasureSpec.getSize(widthMeasureSpec);
        int innerWidth = Math.max(0, width - getPaddingLeft() - getPaddingRight());
        int childWidthSpec = MeasureSpec.makeMeasureSpec(innerWidth, MeasureSpec.EXACTLY);
        int availableForChildren = Math.max(0, maxHeight - getPaddingTop() - getPaddingBottom());

        View bodyView = null;
        int usedHeight = 0;

        for (int i = 0; i < getChildCount(); i++) {
            View child = getChildAt(i);
            if (child.getVisibility() == GONE) continue;
            if (child.getId() == R.id.vlc_settings_body_stack) {
                bodyView = child;
                continue;
            }
            LayoutParams lp = (LayoutParams) child.getLayoutParams();
            int remaining = Math.max(0, availableForChildren - usedHeight - lp.topMargin - lp.bottomMargin);
            int childHeightSpec = lp.height >= 0
                ? MeasureSpec.makeMeasureSpec(Math.min(lp.height, remaining), MeasureSpec.EXACTLY)
                : MeasureSpec.makeMeasureSpec(remaining, MeasureSpec.AT_MOST);
            child.measure(childWidthSpec, childHeightSpec);
            usedHeight += child.getMeasuredHeight() + lp.topMargin + lp.bottomMargin;
        }

        if (bodyView != null) {
            LayoutParams lp = (LayoutParams) bodyView.getLayoutParams();
            int remaining = Math.max(0, availableForChildren - usedHeight - lp.topMargin - lp.bottomMargin);
            bodyView.measure(childWidthSpec, MeasureSpec.makeMeasureSpec(remaining, MeasureSpec.AT_MOST));
            usedHeight += bodyView.getMeasuredHeight() + lp.topMargin + lp.bottomMargin;
        }

        int finalHeight = Math.min(maxHeight, usedHeight + getPaddingTop() + getPaddingBottom());
        setMeasuredDimension(resolveSize(width, widthMeasureSpec), resolveSize(finalHeight, heightMeasureSpec));
    }
}
