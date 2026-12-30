// Never initialize a profile field on the public landing view.
Component({
  properties: {
    kind: String,
    value: String,
    disabled: Boolean,
    label: String
  },
  methods: {
    onEdit(e) {
      const value=e.detail&&e.detail.value;
      this.triggerEvent('edit',{value:typeof value==='string'?value:''});
    },
    onPhone(e) {
      const code=e.detail&&e.detail.code;
      this.triggerEvent('verify',{code:typeof code==='string'?code:''});
    }
  }
});
