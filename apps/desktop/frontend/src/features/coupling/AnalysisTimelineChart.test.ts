import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { expect, it, vi } from 'vitest';
import AnalysisTimelineChart from './AnalysisTimelineChart.vue';

it('follows the pointer within the same hour, stays inside the chart and hides on leave', async () => {
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const originalBounds = HTMLElement.prototype.getBoundingClientRect;
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this instanceof HTMLCanvasElement) return new DOMRect(20, 40, 550, 175);
    if (this.getAttribute('role') === 'tooltip') return new DOMRect(0, 0, 150, 60);
    return originalBounds.call(this);
  });
  const wrapper = mount(AnalysisTimelineChart, {
    props: {
      data: {
        timestamps: ['2026-11-01T00:00:00', '2026-11-01T01:00:00'],
        lines: [{ key: 'original', label: '原始负荷', color: '#526d80', values: ['110', '170'] }],
      },
    },
  });

  try {
    const chart = wrapper.get('canvas');
    const move = async (clientX: number, clientY: number) => {
      chart.element.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
      await nextTick();
      return wrapper.get<HTMLElement>('[role="tooltip"]');
    };
    const first = await move(110, 75);
    const { left: initialLeft, top: initialTop } = first.element.style;
    const second = await move(140, 100);
    expect(first.text()).toContain('00:00');
    expect(second.text()).toContain('00:00');
    expect(parseFloat(second.element.style.left)).toBeGreaterThan(parseFloat(initialLeft));
    expect(parseFloat(second.element.style.top)).toBeGreaterThan(parseFloat(initialTop));

    const edge = await move(520, 187);
    expect(edge.text()).toContain('01:00');
    expect(parseFloat(edge.element.style.left) + 150).toBeLessThan(500);
    expect(parseFloat(edge.element.style.top) + 60).toBeLessThan(147);
    await wrapper.get('.timeline').trigger('pointerleave');
    expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
  } finally {
    wrapper.unmount();
    bounds.mockRestore();
    canvasContext.mockRestore();
  }
});
